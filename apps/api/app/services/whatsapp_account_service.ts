import { randomInt, randomUUID } from 'node:crypto'
import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import redis from '@adonisjs/redis/services/main'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import WhatsAppAccount, { type TemplateState } from '#models/whatsapp_account'
import WhatsAppAccountRepository from '#repositories/whatsapp_account_repository'
import type Store from '#models/store'
import type User from '#models/user'
import WhatsAppClient, { WhatsAppApiError } from '#whatsapp/client'
import { whatsappConfig } from '#whatsapp/config'
import { presentConnection, publicFeatures } from '#whatsapp/present'
import { NOTICES, type NoticeKind } from '#whatsapp/notices'
import { TEMPLATE_DEFINITIONS, TEMPLATE_LANGUAGE } from '#whatsapp/templates'
import env from '#start/env'

export type ConnectInput = {
  /** Embedded Signup's code (5 minutes). */
  code?: string
  /** Or a token already in hand (`whatsapp:connect`, a system user of the app's business). */
  token?: string
  /** Both left out: found from the token (`discover`). */
  wabaId?: string
  phoneNumberId?: string
  businessId?: string | null
  /** Finished as a WhatsApp Business app number (coexistence): not registered by us. */
  coexistence?: boolean
  /** The number is already on the Cloud API with a PIN we don't know (a test number). */
  skipRegister?: boolean
}

/** Meta answered something that only the manager can fix: show its reason. */
function refused(error: unknown, fallback: string): never {
  if (error instanceof WhatsAppApiError) {
    if (error.status === 0 || error.status >= 500) {
      throw new AppException(
        'O WhatsApp (Meta) não respondeu. Tente de novo em instantes.',
        503,
        'E_WHATSAPP_UNAVAILABLE'
      )
    }
    throw new AppException(`${fallback} (${error.message})`, 422, 'E_WHATSAPP_REFUSED', {
      metaCode: error.code,
    })
  }
  throw error
}

const numberInUse = () =>
  new AppException('Este número já está conectado a outra loja.', 409, 'E_WHATSAPP_NUMBER_IN_USE')

/**
 * Two connects at once: the unique indexes keep one account per store and
 * per number; the loser answers as the check before them would have.
 */
function sameAccountRace(error: unknown): never {
  if ((error as { code?: string })?.code === '23505') {
    const constraint = String((error as { constraint?: string }).constraint ?? '')
    if (constraint.includes('phone_number_id')) throw numberInUse()
    throw new AppException(
      'O WhatsApp acabou de ser conectado em outra tela. Atualize a página.',
      409,
      'E_WHATSAPP_CONNECTING'
    )
  }
  throw error
}

/**
 * A store's WhatsApp number (ADR 0025): connecting it through Embedded
 * Signup, our templates in its WABA, the webhook override and the switches.
 */
@inject()
export default class WhatsAppAccountService {
  constructor(
    private client: WhatsAppClient,
    private repo: WhatsAppAccountRepository
  ) {}

  async forStore(storeId: string, trx?: TransactionClientContract) {
    return await this.repo.findInStore(storeId, trx)
  }

  /** The store's account, or 404 when it has none. */
  async connectedInStore(storeId: string, trx?: TransactionClientContract) {
    const account = await this.repo.findInStore(storeId, trx)
    if (!account) throw notConnected()
    return account
  }

  assertEnabled() {
    if (!whatsappConfig().enabled) {
      // A configuration of the platform, not a hiccup to retry.
      throw new AppException(
        'O WhatsApp não está configurado neste servidor.',
        409,
        'E_WHATSAPP_DISABLED'
      )
    }
  }

  /**
   * Finishes Embedded Signup: the business token, the number registered on
   * the Cloud API, the app subscribed to the WABA with our callback, and our
   * templates submitted for review. Doing it again (same or another number)
   * replaces the store's connection.
   */
  async connect(store: Store, input: ConnectInput, actor?: User) {
    this.assertEnabled()
    // One connect or refresh per store at a time (two would each register
    // and subscribe, and only one is saved).
    const release = await claim(storeKey(store.id))
    try {
      return await this.connectStore(store, input, actor)
    } finally {
      await release()
    }
  }

  private async connectStore(store: Store, input: ConnectInput, actor?: User) {
    let token = input.token
    if (!token) {
      try {
        token = await this.client.exchangeCode(input.code ?? '')
      } catch (error) {
        refused(error, 'O cadastro no WhatsApp expirou ou foi recusado. Conecte de novo')
      }
    }

    // Embedded Signup's window message names the WABA and number. A WhatsApp
    // Business app onboarding names only the WABA (its only number is used),
    // and when no message reached the page the token says which WABA it was.
    // Only the app onboarding's event comes without the number; any other
    // signup that ended without one has nothing to connect (and taking the
    // WABA's existing number would register it away from its current use).
    if (input.wabaId && !input.phoneNumberId && !input.coexistence) {
      throw new AppException(
        'O cadastro terminou sem um número. Conecte de novo e escolha o número da loja.',
        422,
        'E_WHATSAPP_CHOOSE_NUMBER'
      )
    }
    const fromWindow = Boolean(input.wabaId && input.phoneNumberId)
    const { wabaId, phoneNumberId } = fromWindow
      ? { wabaId: input.wabaId!, phoneNumberId: input.phoneNumberId! }
      : await this.discover(token, input.wabaId)

    // One connect per number at a time: two would each register it with
    // their own PIN, and the one saved might not be the number's.
    const release = await claim(`whatsapp:connecting:${phoneNumberId}`)
    try {
      return await this.connectNumber(store, input, actor, {
        token,
        wabaId,
        phoneNumberId,
        fromWindow,
      })
    } finally {
      await release()
    }
  }

  private async connectNumber(
    store: Store,
    input: ConnectInput,
    actor: User | undefined,
    found: { token: string; wabaId: string; phoneNumberId: string; fromWindow: boolean }
  ) {
    const { token, wabaId, phoneNumberId, fromWindow } = found
    if (await this.repo.numberTakenElsewhere(phoneNumberId, store.id)) throw numberInUse()

    let info
    try {
      info = await this.client.phoneNumber(token, phoneNumberId)
    } catch (error) {
      refused(error, 'Não foi possível ler o número escolhido')
    }

    const current = await this.forStore(store.id)
    const sameNumber = current?.phoneNumberId === phoneNumberId
    // Another WABA than before: unsubscribed only once the new one is saved,
    // so a refused reconnect leaves the working one as it was.
    const previous =
      current && current.wabaId !== wabaId
        ? { wabaId: current.wabaId, token: current.accessToken }
        : null
    const pin =
      (sameNumber && current?.registerPin) || String(randomInt(0, 1_000_000)).padStart(6, '0')
    // A WhatsApp Business app number is already registered (and must stay
    // on the phone): told by the signup's event, or by Meta itself, so the
    // code-only path can't register it by mistake.
    const coexistence = Boolean(input.coexistence || info.is_on_biz_app)
    const onboarding = coexistence && !input.token
    // Only the code arrived and Meta couldn't say whether the number is on
    // the app (a Graph version without the field): registering an app number
    // would take it off the phone, so ask to connect again instead.
    if (!input.token && !input.coexistence && !fromWindow && info.is_on_biz_app === undefined) {
      throw new AppException(
        'Não foi possível confirmar o tipo do número com a Meta. Conecte de novo.',
        422,
        'E_WHATSAPP_UNKNOWN_NUMBER'
      )
    }

    if (!coexistence && !input.skipRegister) {
      try {
        await this.client.registerPhone(token, phoneNumberId, pin)
      } catch (error) {
        refused(error, 'O WhatsApp recusou ativar o número na API')
      }
    }

    const { webhookUrl, verifyToken } = whatsappConfig()
    try {
      await this.client.subscribeApp(token, wabaId, webhookUrl, verifyToken ?? '')
    } catch (error) {
      refused(error, 'O WhatsApp recusou o endereço de avisos (webhook)')
    }

    const account = current ?? new WhatsAppAccount()
    account.merge({
      storeId: store.id,
      wabaId: wabaId,
      phoneNumberId: phoneNumberId,
      businessId: input.businessId ?? null,
      displayPhoneNumber: info.display_phone_number,
      verifiedName: info.verified_name ?? null,
      accessToken: token,
      // The PIN we registered with; kept only when we did register it.
      registerPin:
        coexistence || input.skipRegister ? (sameNumber ? current!.registerPin : null) : pin,
      coexistence,
      webhookSubscribedAt: DateTime.now(),
      paymentIssueAt: null,
      brokenAt: null,
      lastError: null,
      connectedById: actor?.id ?? current?.connectedById ?? null,
      ...(!sameNumber && { templates: {}, templatesCheckedAt: null }),
      // Each Embedded Signup onboarding of an app number allows (and needs)
      // its own contacts and history sync; a token reconnect keeps the last.
      ...(onboarding && { appSync: {}, appOnboardedAt: DateTime.now() }),
      ...(!coexistence && { appSync: {}, appOnboardedAt: null }),
    })
    if (!current) {
      account.notifyOrders = true
      account.customerLogin = true
      account.templates = {}
    }
    await account.save().catch(sameAccountRace)
    // Which way Embedded Signup gave the WABA and number (Grafana: this message).
    logger.info(
      {
        storeId: store.id,
        via: input.token
          ? 'command'
          : fromWindow
            ? 'window_message'
            : input.wabaId
              ? 'window_waba_only'
              : 'token_discovery',
        wabaId,
        phoneNumberId,
        coexistence,
      },
      'WhatsApp connected'
    )

    if (previous) {
      await this.client.unsubscribeApp(previous.token, previous.wabaId).catch((error) => {
        logger.warn({ err: error, storeId: store.id }, 'could not unsubscribe the previous WABA')
      })
    }

    // Templates are submitted by the job, right away: one by one they take
    // about 5 s each at Meta, far too long to keep the manager waiting. The
    // job then polls their review (their webhook isn't ours to receive).
    // The development fake answers at once (and e2e has no worker): inline.
    if (whatsappConfig().fake) await this.syncTemplates(account, { create: true })
    const { default: SyncWhatsAppTemplates } = await import('#jobs/sync_whatsapp_templates')
    await SyncWhatsAppTemplates.scheduleFor(account, 0, { now: !whatsappConfig().fake })
    // Coexistence: contacts and history are synced right away (Meta allows
    // it once, within 24 hours of the onboarding).
    if (onboarding) {
      const { default: SyncWhatsAppBusinessApp } = await import('#jobs/sync_whatsapp_business_app')
      await SyncWhatsAppBusinessApp.dispatchFor(account)
    }

    return account
  }

  /**
   * The WABA and number a signup token was granted, when the page didn't
   * get them from Meta's window: the token's WhatsApp scope names the WABA
   * (`debug_token`), and the WABA must have exactly one number.
   */
  private async discover(token: string, knownWabaId?: string) {
    let wabaIds: string[]
    if (knownWabaId) {
      wabaIds = [knownWabaId]
    } else {
      try {
        wabaIds = await this.client.grantedWabas(token)
      } catch (error) {
        refused(error, 'Não foi possível ler a conta do WhatsApp escolhida')
      }
    }
    if (wabaIds.length !== 1) {
      throw new AppException(
        wabaIds.length === 0
          ? 'O cadastro terminou sem uma conta do WhatsApp. Conecte de novo e escolha uma.'
          : 'Mais de uma conta do WhatsApp foi liberada. Conecte de novo escolhendo só a da loja.',
        422,
        'E_WHATSAPP_CHOOSE_ACCOUNT'
      )
    }
    const wabaId = wabaIds[0]
    let numbers
    try {
      numbers = await this.client.phoneNumbers(token, wabaId)
    } catch (error) {
      refused(error, 'Não foi possível ler os números da conta do WhatsApp')
    }
    if (numbers.length !== 1) {
      throw new AppException(
        numbers.length === 0
          ? 'A conta do WhatsApp não tem número. Conecte de novo e adicione o da loja.'
          : 'A conta do WhatsApp tem mais de um número. Conecte de novo escolhendo o da loja.',
        422,
        'E_WHATSAPP_CHOOSE_NUMBER'
      )
    }
    return { wabaId, phoneNumberId: numbers[0].id }
  }

  /**
   * Reads our templates' status in the WABA and, with `create`, submits the
   * missing ones. A token that stopped working marks the connection broken.
   */
  async syncTemplates(account: WhatsAppAccount, options: { create: boolean }) {
    // The connection this read is for: a reconnect meanwhile keeps its own.
    const subscribedAt = account.webhookSubscribedAt
    let existing
    try {
      existing = await this.client.listTemplates(account.accessToken, account.wabaId)
    } catch (error) {
      await this.noteFailure(account, error)
      throw error
    }

    const frontendUrl = env.get('FRONTEND_URL').replace(/\/$/, '')
    const templates: Record<string, TemplateState> = {}
    for (const definition of TEMPLATE_DEFINITIONS) {
      const found = existing.find(
        (template) => template.name === definition.name && template.language === TEMPLATE_LANGUAGE
      )
      if (found) {
        templates[definition.name] = {
          id: found.id,
          status: found.status,
          category: found.category,
          reason:
            found.rejected_reason && found.rejected_reason !== 'NONE'
              ? found.rejected_reason
              : null,
        }
        continue
      }
      if (!options.create) {
        templates[definition.name] = { id: null, status: 'MISSING', category: null, reason: null }
        continue
      }
      try {
        const created = await this.client.createTemplate(
          account.accessToken,
          account.wabaId,
          definition.create(frontendUrl)
        )
        templates[definition.name] = {
          id: created.id,
          status: created.status ?? 'PENDING',
          category: created.category ?? definition.category,
          reason: null,
        }
      } catch (error) {
        if (error instanceof WhatsAppApiError && error.transient) throw error
        templates[definition.name] = {
          id: null,
          status: 'MISSING',
          category: null,
          reason: error instanceof Error ? error.message.slice(0, 200) : null,
        }
      }
    }

    const checkedAt = DateTime.now()
    const saved = await this.repo.updateIfSameConnection(account.id, subscribedAt, {
      templates: JSON.stringify(templates),
      templatesCheckedAt: checkedAt.toJSDate(),
    })
    if (saved) setSaved(account, { templates, templatesCheckedAt: checkedAt })
    return account
  }

  /**
   * Applies the webhook override again (a new domain, or Meta lost it) to
   * the store's current connection, read under the store's claim.
   */
  async resubscribeInStore(storeId: string) {
    const release = await claim(storeKey(storeId))
    try {
      const account = await this.connectedInStore(storeId)
      await this.resubscribe(account)
      await this.keepPolling(account)
      return account
    } finally {
      await release()
    }
  }

  private async resubscribe(account: WhatsAppAccount) {
    const { webhookUrl, verifyToken } = whatsappConfig()
    try {
      await this.client.subscribeApp(
        account.accessToken,
        account.wabaId,
        webhookUrl,
        verifyToken ?? ''
      )
    } catch (error) {
      await this.noteFailure(account, error)
      throw error
    }
    account.webhookSubscribedAt = DateTime.now()
    await account.save()
  }

  /**
   * The review polling follows the subscription (its generation): after a
   * resubscribe the old chain stops, so templates still waiting get a new
   * one. Best effort: the subscription already changed at Meta.
   */
  private async keepPolling(account: WhatsAppAccount) {
    if (!account.templatesWaiting) return
    try {
      const { default: SyncWhatsAppTemplates } = await import('#jobs/sync_whatsapp_templates')
      await SyncWhatsAppTemplates.scheduleFor(account, 0)
    } catch (error) {
      logger.warn(
        { err: error, storeId: account.storeId },
        'could not schedule the template polling'
      )
    }
  }

  /**
   * "Atualizar" in the panel: the number's name, the templates and the
   * override again, on the connection read under the store's claim (a
   * reconnect in another tab is never written over).
   */
  async refresh(storeId: string) {
    this.assertEnabled()
    const release = await claim(storeKey(storeId))
    try {
      return await this.refreshConnection(await this.connectedInStore(storeId))
    } finally {
      await release()
    }
  }

  private async refreshConnection(account: WhatsAppAccount) {
    try {
      const info = await this.client.phoneNumber(account.accessToken, account.phoneNumberId)
      account.displayPhoneNumber = info.display_phone_number
      account.verifiedName = info.verified_name ?? account.verifiedName
      await this.resubscribe(account)
      await this.syncTemplates(account, { create: true })
    } catch (error) {
      await this.noteFailure(account, error)
      refused(error, 'Não foi possível atualizar a conexão com o WhatsApp')
    }
    account.brokenAt = null
    account.lastError = null
    await account.save()
    await this.keepPolling(account)
    return account
  }

  /**
   * The switches, saved under the account's lock (`outer`: the caller's
   * transaction, Pipo's, which compared them under the same lock): two saves
   * at once never lose each other's notices.
   */
  async updateSettings(
    storeId: string,
    input: {
      notifyOrders?: boolean
      customerLogin?: boolean
      attendantEnabled?: boolean
      attendantAi?: boolean
      attendantModel?: string | null
      notices?: Partial<Record<NoticeKind, boolean>>
    },
    outer?: TransactionClientContract
  ) {
    const run = async (trx: TransactionClientContract) => {
      const account = await this.repo.lockInStore(storeId, trx)
      if (!account) throw notConnected()
      return await this.applySettings(account, input, trx)
    }
    return outer ? await run(outer) : await db.transaction(run)
  }

  private async applySettings(
    account: WhatsAppAccount,
    input: Parameters<WhatsAppAccountService['updateSettings']>[1],
    trx: TransactionClientContract
  ) {
    const { notices, ...switches } = input
    if (switches.attendantModel) {
      const store = await account.related('store').query().useTransaction(trx).firstOrFail()
      if (!store.usableAssistantModels().some((model) => model.id === switches.attendantModel)) {
        throw new AppException(
          'Esse modelo não está entre os modelos do assistente da loja.',
          422,
          'E_ASSISTANT_MODEL'
        )
      }
    }
    account.merge(switches)
    if (notices) {
      // Only what differs from each notice's default is kept.
      const next = { ...account.notices }
      for (const notice of NOTICES) {
        const on = notices[notice.kind]
        if (on === undefined) continue
        if (on === notice.defaultOn) delete next[notice.kind]
        else next[notice.kind] = on
      }
      account.notices = next
    }
    await account.useTransaction(trx).save()
    return account
  }

  /**
   * Disconnects the store: the app leaves the WABA (best effort: the number
   * may already be gone) and the connection is forgotten. Sent messages stay.
   */
  async disconnect(account: WhatsAppAccount) {
    try {
      await this.client.unsubscribeApp(account.accessToken, account.wabaId)
    } catch (error) {
      logger.warn({ err: error, storeId: account.storeId }, 'could not unsubscribe from the WABA')
    }
    await account.delete()
  }

  /** A refusal that says something about the connection itself. */
  /**
   * A broken token or a payment refusal, recorded only while the account is
   * still the connection it was read as (`webhook_subscribed_at`): a send or
   * read with the old token failing never marks a reconnect broken.
   */
  async noteFailure(account: WhatsAppAccount, error: unknown) {
    if (!(error instanceof WhatsAppApiError)) return
    let fields: Partial<Pick<WhatsAppAccount, 'brokenAt' | 'lastError' | 'paymentIssueAt'>>
    if (error.tokenInvalid) {
      fields = { brokenAt: DateTime.now(), lastError: error.message.slice(0, 300) }
    } else if (error.paymentIssue && !account.paymentIssueAt) {
      fields = { paymentIssueAt: DateTime.now() }
    } else {
      return
    }
    const saved = await this.repo.updateIfSameConnection(
      account.id,
      account.webhookSubscribedAt,
      Object.fromEntries(
        Object.entries(fields).map(([key, value]) => [
          key,
          value instanceof DateTime ? value.toJSDate() : value,
        ])
      )
    )
    if (saved) setSaved(account, fields)
  }

  /** What the public menu offers (`#whatsapp/present`). */
  publicFeatures(account: WhatsAppAccount | null) {
    return publicFeatures(account)
  }

  /** What the panel shows (WhatsAppConnection contract); never the token. */
  present(account: WhatsAppAccount | null) {
    return presentConnection(account, whatsappConfig())
  }
}

/**
 * Fields already written by a conditional update: on the model and in its
 * `$original`, so a later `save()` ("Atualizar") doesn't write them again
 * over a reconnect that came in between.
 */
function setSaved(account: WhatsAppAccount, fields: Partial<WhatsAppAccount>) {
  account.merge(fields)
  for (const [key, value] of Object.entries(fields)) account.$original[key] = value
}

function storeKey(storeId: string) {
  return `whatsapp:connecting:store:${storeId}`
}

/**
 * Held while a store's connection or a number is being set up at Meta
 * (Redis, 2 min at most); answers how to let it go.
 */
async function claim(key: string) {
  const owner = randomUUID()
  const claimed = await redis.set(key, owner, 'EX', 120, 'NX')
  if (!claimed) {
    throw new AppException(
      'O WhatsApp está sendo conectado ou atualizado em outra tela. Aguarde e atualize a página.',
      409,
      'E_WHATSAPP_CONNECTING'
    )
  }
  return async () => {
    await redis
      .eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0",
        1,
        key,
        owner
      )
      .catch((error) => logger.warn({ err: error, key }, 'could not release the connect lock'))
  }
}

function notConnected() {
  return new AppException('Esta loja não tem WhatsApp conectado.', 404, 'E_WHATSAPP_NOT_CONNECTED')
}
