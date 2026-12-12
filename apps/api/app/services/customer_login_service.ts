import { randomBytes, randomUUID } from 'node:crypto'
import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import {
  CHALLENGE_MINUTES,
  MAX_ATTEMPTS,
  SENDS_PER_PHONE,
  SENDS_WINDOW_MINUTES,
  claimIsOver,
  codesIn,
  messageCode,
  typedCode,
} from '#customers/login_code'
import { maskPhone, normalizeBrazilianPhone, phoneFromWaId, phoneVariants } from '#helpers/phone'
import { codeHmac, sameHash, sha256 } from '#helpers/secret_hash'
import CustomerLoginChallenge, { LoginMethod } from '#models/customer_login_challenge'
import type Store from '#models/store'
import type WhatsAppAccount from '#models/whatsapp_account'
import { MessageKind } from '#models/whatsapp_message'
import CustomerSessionService from '#services/customer_session_service'
import WhatsAppAccountService from '#services/whatsapp_account_service'
import WhatsAppMessageService from '#services/whatsapp_message_service'
import { LOGIN_CODE_MINUTES, loginReply, TEMPLATES } from '#whatsapp/templates'

/** Rows a conditional UPDATE changed (pg answers a count, or a list of them). */
const changedRows = (result: number[] | number) =>
  Number((Array.isArray(result) ? result[0] : result) ?? 0)

const expired = () =>
  new AppException('Esse pedido de acesso expirou. Comece de novo.', 410, 'E_LOGIN_EXPIRED')

const locked = () =>
  new AppException('Muitas tentativas. Peça outro código.', 429, 'E_LOGIN_LOCKED')

/**
 * Proving a customer's phone to open their order history (ADR 0025).
 * Customers have no account: sending us a code from their WhatsApp, or
 * typing one we sent, opens a session for that store (`CustomerSessionService`).
 */
@inject()
export default class CustomerLoginService {
  constructor(
    private accounts: WhatsAppAccountService,
    private messages: WhatsAppMessageService,
    private sessions: CustomerSessionService
  ) {}

  private async loginAccount(store: Store) {
    const account = await this.accounts.forStore(store.id)
    if (!account || !account.isUsable || !account.customerLogin) {
      throw new AppException(
        'Esta loja não oferece acesso ao histórico pelo WhatsApp.',
        409,
        'E_CUSTOMER_LOGIN_UNAVAILABLE'
      )
    }
    return account
  }

  /**
   * The challenge an earlier request with the same Idempotency-Key started
   * (its answer got lost and the client tried again), with a fresh secret:
   * the first one never reached the browser. Null when there is none.
   */
  private async repeated(storeId: string, method: LoginMethod, key: string | undefined) {
    if (!key) return null
    const challenge = await CustomerLoginChallenge.query()
      .where({ storeId, method, startKeyHash: sha256(key) })
      .whereNull('claimedAt')
      .where('expiresAt', '>', DateTime.now().toSQL()!)
      .first()
    if (!challenge) return null
    const secret = randomBytes(32).toString('base64url')
    challenge.secretHash = sha256(secret)
    await challenge.save()
    return { challenge, secret }
  }

  /** A challenge row; the same key at the same time loses the unique index and repeats. */
  private async create(
    attributes: Partial<CustomerLoginChallenge>,
    storeId: string,
    method: LoginMethod,
    key: string | undefined
  ) {
    const secret = randomBytes(32).toString('base64url')
    try {
      const challenge = await CustomerLoginChallenge.create({
        ...attributes,
        storeId,
        method,
        secretHash: sha256(secret),
        startKeyHash: key ? sha256(key) : null,
        attempts: 0,
      })
      return { challenge, secret, created: true }
    } catch (error) {
      const again =
        (error as { code?: string }).code === '23505' && (await this.repeated(storeId, method, key))
      if (!again) throw error
      return { ...again, created: false }
    }
  }

  /**
   * "Entrar pelo WhatsApp": a code for the customer to send us from their
   * phone, and the wa.me link that writes it for them. Their message, from
   * their number, proves the phone. Safe to repeat with the same key.
   */
  async startByMessage(store: Store, key?: string) {
    const account = await this.loginAccount(store)
    const { challenge, secret } =
      (await this.repeated(store.id, LoginMethod.MESSAGE, key)) ??
      (await this.create(
        {
          code: messageCode(),
          expiresAt: DateTime.now().plus({ minutes: CHALLENGE_MINUTES }),
        },
        store.id,
        LoginMethod.MESSAGE,
        key
      ))
    const text = `Quero ver meus pedidos na ${store.name}. Código: ${challenge.code}`
    return {
      id: challenge.id,
      secret,
      method: LoginMethod.MESSAGE,
      code: challenge.code!,
      link: `https://wa.me/${account.waNumber}?text=${encodeURIComponent(text)}`,
      displayPhoneNumber: account.displayPhoneNumber,
      expiresAt: challenge.expiresAt.toISO()!,
    }
  }

  /**
   * "Receber um código": we send the authentication template to the phone
   * typed. The same key again returns the same challenge without sending
   * another (paid) code; a code that couldn't be sent leaves nothing behind,
   * so it doesn't count against the phone's limit.
   */
  async startByCode(store: Store, phoneInput: string, key?: string) {
    const account = await this.loginAccount(store)
    if (!account.templateApproved(TEMPLATES.LOGIN_CODE)) {
      throw new AppException(
        'O envio de código ainda não está liberado nesta loja. Entre pelo WhatsApp.',
        409,
        'E_CUSTOMER_LOGIN_UNAVAILABLE'
      )
    }
    const phone = normalizeBrazilianPhone(phoneInput)
    if (!phone) throw new AppException('Confira o número de celular.', 422, 'E_PHONE_INVALID')

    const again = await this.repeated(store.id, LoginMethod.CODE, key)
    if (again) return this.codeChallenge(again.challenge, again.secret)

    // The id first, so the row is written once with its code's HMAC.
    const id = randomUUID()
    const code = typedCode()
    const secret = randomBytes(32).toString('base64url')
    let challenge: CustomerLoginChallenge
    try {
      challenge = await db.transaction(async (trx) => {
        // One start per phone at a time: parallel requests can't all read a
        // count under the limit (each code is a paid message).
        await trx.rawQuery('SELECT pg_advisory_xact_lock(hashtext(?))', [
          `customer-login:${store.id}:${phone}`,
        ])
        const recent = await CustomerLoginChallenge.query({ client: trx })
          .where({ storeId: store.id, method: LoginMethod.CODE })
          .whereIn('phone', phoneVariants(phone))
          .where('createdAt', '>', DateTime.now().minus({ minutes: SENDS_WINDOW_MINUTES }).toSQL()!)
          .count('* as total')
          .first()
        if (Number(recent?.$extras.total ?? 0) >= SENDS_PER_PHONE) {
          throw new AppException(
            'Muitos códigos para este número. Espere alguns minutos ou entre pelo WhatsApp.',
            429,
            'E_LOGIN_TOO_MANY'
          )
        }
        return await CustomerLoginChallenge.create(
          {
            id,
            storeId: store.id,
            method: LoginMethod.CODE,
            phone,
            codeHash: codeHmac(id, code),
            secretHash: sha256(secret),
            startKeyHash: key ? sha256(key) : null,
            attempts: 0,
            expiresAt: DateTime.now().plus({ minutes: LOGIN_CODE_MINUTES }),
          },
          { client: trx }
        )
      })
    } catch (error) {
      // The same key at the same time: the other request started it.
      const repeat =
        (error as { code?: string }).code === '23505' &&
        (await this.repeated(store.id, LoginMethod.CODE, key))
      if (repeat) return this.codeChallenge(repeat.challenge, repeat.secret)
      throw error
    }

    try {
      // `unknown` (Meta didn't answer): the code may be on the phone, so the
      // challenge stays; the customer types it or asks for another.
      await this.messages.sendCode(account, challenge.id, phone, code)
    } catch (error) {
      // Refused for sure: nothing was sent, nothing counts against the phone.
      await challenge.delete()
      throw error
    }
    return this.codeChallenge(challenge, secret)
  }

  private codeChallenge(challenge: CustomerLoginChallenge, secret: string) {
    return {
      id: challenge.id,
      secret,
      method: LoginMethod.CODE,
      phone: maskPhone(challenge.phone!),
      expiresAt: challenge.expiresAt.toISO()!,
    }
  }

  /**
   * A message reached the store's number (webhook). When it carries the
   * code of a pending "Entrar pelo WhatsApp", the sender's number is the
   * customer's: the challenge is verified and they get a reply. Any other
   * message is the store's business, ignored here.
   */
  async receiveMessage(account: WhatsAppAccount, from: string | undefined, text: string) {
    if (!from) return false
    const phone = phoneFromWaId(from)
    if (!phone) return false
    const candidates = codesIn(text)
    if (candidates.length === 0) return false

    // Unverified first; one this phone already verified is the same message
    // delivered again (Meta resends a whole batch): still the login's, never
    // the attendant's.
    const challenge = await CustomerLoginChallenge.query()
      .where({ storeId: account.storeId, method: LoginMethod.MESSAGE })
      .whereIn('code', candidates)
      .where((query) => query.whereNull('verifiedAt').orWhere('phone', phone))
      .where('expiresAt', '>', DateTime.now().toSQL()!)
      .orderByRaw('verified_at is null desc')
      .orderBy('createdAt', 'desc')
      .first()
    if (!challenge) return false
    if (challenge.verifiedAt) return true

    // Conditional: two deliveries of the same webhook verify it once.
    const updated = await CustomerLoginChallenge.query()
      .where('id', challenge.id)
      .whereNull('verifiedAt')
      .update({ verifiedAt: DateTime.now().toJSDate(), phone })
    if (changedRows(updated) === 0) return true

    const store = await account.related('store').query().firstOrFail()
    await this.messages.queue({
      storeId: account.storeId,
      kind: MessageKind.LOGIN_REPLY,
      dedupKey: `login:${challenge.id}:reply`,
      to: from,
      content: {
        type: 'text',
        body: loginReply(store.name),
      },
    })
    return true
  }

  /**
   * The browser that started it asks for its session (polling while the
   * customer sends the message, or with the code typed). Once: a second
   * claim gets 410, except the same Idempotency-Key again (the answer got
   * lost), which gets that session with a fresh token.
   */
  async claim(
    store: Store,
    challengeId: string,
    secret: string,
    code?: string | null,
    key?: string
  ) {
    const challenge = await CustomerLoginChallenge.query()
      .where({ id: challengeId, storeId: store.id })
      .first()
    if (!challenge || !sameHash(challenge.secretHash, sha256(secret))) {
      throw new AppException('Pedido de acesso não encontrado.', 404, 'E_LOGIN_NOT_FOUND')
    }
    if (challenge.claimedAt) {
      const sameRequest =
        key &&
        challenge.claimKeyHash &&
        challenge.sessionId &&
        sameHash(challenge.claimKeyHash, sha256(key))
      if (!sameRequest) throw expired()
      // The answer got lost: the same session, with a new token (the old one never arrived).
      const reissued = await this.sessions.reissue(store.id, challenge.sessionId!)
      if (!reissued) throw expired()
      return await this.verified(store, reissued.session.phone, reissued.token)
    }
    if (claimIsOver(challenge)) throw expired()

    if (challenge.method === LoginMethod.CODE && !challenge.verifiedAt) {
      if (!code) {
        if (challenge.attempts >= MAX_ATTEMPTS) throw locked()
        return { status: 'pending' as const }
      }
      await this.checkCode(challenge, code)
    }

    if (!challenge.verifiedAt || !challenge.phone) return { status: 'pending' as const }

    const token = await db.transaction(async (trx) => {
      // Conditional: two polls at once get one session.
      const claimed = await CustomerLoginChallenge.query({ client: trx })
        .where('id', challenge.id)
        .whereNull('claimedAt')
        .update({ claimedAt: DateTime.now().toJSDate(), claimKeyHash: key ? sha256(key) : null })
      if (changedRows(claimed) === 0) return null
      const opened = await this.sessions.open(store.id, challenge.phone!, trx)
      await CustomerLoginChallenge.query({ client: trx })
        .where('id', challenge.id)
        .update({ sessionId: opened.session.id })
      return opened.token
    })
    if (!token) throw expired()
    return await this.verified(store, challenge.phone, token)
  }

  private async verified(store: Store, phone: string, customerToken: string) {
    return {
      status: 'verified' as const,
      customerToken,
      customer: await this.sessions.customerOf(store.id, phone),
    }
  }

  /**
   * A typed code. Each guess takes one of the five attempts atomically
   * before it is compared, so guesses sent at the same time can't share a
   * count read before any of them was recorded.
   */
  private async checkCode(challenge: CustomerLoginChallenge, code: string) {
    const [taken] = await db
      .from('customer_login_challenges')
      .where('id', challenge.id)
      .whereNull('verified_at')
      .where('attempts', '<', MAX_ATTEMPTS)
      .increment('attempts', 1)
      .returning('attempts')
    if (!taken) {
      // Out of attempts, or a guess at the same time got it right.
      await challenge.refresh()
      if (challenge.verifiedAt) return
      throw locked()
    }
    const attempts = Number((taken as { attempts: number }).attempts ?? taken)
    const right = challenge.codeHash && sameHash(challenge.codeHash, codeHmac(challenge.id, code))
    if (!right) {
      throw new AppException('Código incorreto.', 422, 'E_LOGIN_CODE_INVALID', {
        attemptsLeft: Math.max(0, MAX_ATTEMPTS - attempts),
      })
    }
    await CustomerLoginChallenge.query()
      .where('id', challenge.id)
      .whereNull('verifiedAt')
      .update({ verifiedAt: DateTime.now().toJSDate() })
    challenge.verifiedAt = DateTime.now()
  }
}
