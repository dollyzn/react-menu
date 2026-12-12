import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import { NO_ANSWER } from '#whatsapp/errors'
import db from '@adonisjs/lucid/services/db'
import redis from '@adonisjs/redis/services/main'
import {
  applyPhoneChange,
  dropPendingChange,
  pendingChange,
  PHONE_WAIT_SECONDS,
} from '#whatsapp/phone_changes'
import WhatsAppConversationRepository from '#repositories/whatsapp_conversation_repository'
import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import OrderChannel from '#enums/order_channel'
import OrderStatus from '#enums/order_status'
import type Order from '#models/order'
import Store from '#models/store'
import WhatsAppAccount from '#models/whatsapp_account'
import { broadcastStoreEvent } from '#helpers/realtime'
import WhatsAppMessage, {
  isAfter,
  type MessageContent,
  CONVERSATION_KINDS,
  MessageKind,
  MessageStatus,
} from '#models/whatsapp_message'
import WhatsAppAccountService from '#services/whatsapp_account_service'
import WhatsAppClient, { WhatsAppApiError } from '#whatsapp/client'
import {
  bodyParams,
  codeComponents,
  noticeOf,
  type NoticeKind,
  TEMPLATE_LANGUAGE,
  TEMPLATES,
  templateComponents,
  templateText,
} from '#whatsapp/templates'
import OrderItem from '#models/order_item'
import PaymentMethod from '#enums/payment_method'
import PaymentStatus from '#enums/payment_status'
import type { StatusUpdate } from '#whatsapp/webhook'
import WaitTimeService from '#services/wait_time_service'
import { waitPhrase } from '#kitchen/wait_estimate'

/** Same as #services/order_service (it imports this service: no import back). */
const BUSINESS_TIMEZONE = 'America/Sao_Paulo'

const KIND: Record<NoticeKind, MessageKind> = {
  received: MessageKind.ORDER_RECEIVED,
  preparing: MessageKind.ORDER_PREPARING,
  ready: MessageKind.ORDER_READY,
  completed: MessageKind.ORDER_COMPLETED,
  cancelled: MessageKind.ORDER_CANCELLED,
}

/** Which notice an order's current state calls for, and its dedup key. */
function orderNotice(order: Order): { notice: NoticeKind; key: string } | null {
  switch (order.status) {
    case OrderStatus.RECEIVED:
      return { notice: 'received', key: `order:${order.id}:received` }
    case OrderStatus.PREPARING:
      return { notice: 'preparing', key: `order:${order.id}:preparing` }
    case OrderStatus.READY:
      // Once per time it became ready (an order sent back and done again is told again).
      return order.readyAt
        ? { notice: 'ready', key: `order:${order.id}:ready:${order.readyAt.toMillis()}` }
        : null
    case OrderStatus.COMPLETED:
      return { notice: 'completed', key: `order:${order.id}:completed` }
    case OrderStatus.CANCELLED:
      return { notice: 'cancelled', key: `order:${order.id}:cancelled` }
    default:
      return null
  }
}

const brl = (value: number) =>
  value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' ')

/** How the order is paid, in the customer's words. */
function paymentLabel(order: Order) {
  if (order.paymentMethod === PaymentMethod.COUNTER) return 'Pagamento na retirada'
  const method = order.paymentMethod === PaymentMethod.PIX ? 'Pix' : 'Cartão'
  return order.paymentStatus === PaymentStatus.PAID ? `${method} (pago)` : method
}

/**
 * Messages through a store's number (ADR 0025): each one is a row first,
 * once per `dedup_key`, then sent by `SendWhatsAppMessage`; Meta's status
 * webhooks update it.
 */
/** A reply still queued this long after it was saved was never handed to Meta (the send times out first). */
const STUCK_AFTER_SECONDS = 60

@inject()
export default class WhatsAppMessageService {
  constructor(
    private client: WhatsAppClient,
    private accounts: WhatsAppAccountService,
    private waits: WaitTimeService
  ) {}

  /**
   * After an order changed (committed): queues the notice its new state
   * calls for, when the customer asked for them and the store can send it.
   * Returns the message to send, or null.
   */
  async queueOrderNotice(order: Order) {
    if (!order.whatsappOptIn || order.channel !== OrderChannel.ONLINE || !order.customerPhone) {
      return null
    }
    const next = orderNotice(order)
    if (!next) return null
    const notice = noticeOf(next.notice)

    const account = await this.accounts.forStore(order.storeId)
    if (!account || !account.isUsable || !account.notifyOrders) return null
    if (!account.noticeOn(notice.kind) || !account.templateApproved(notice.name)) return null
    // "Cancelado" only for an order the customer was told was received: an
    // unpaid Pix left to expire was never confirmed, and each notice is paid.
    if (notice.kind === 'cancelled') {
      const told = await WhatsAppMessage.query()
        .where({ dedupKey: `order:${order.id}:received` })
        .whereNotIn('status', [MessageStatus.FAILED, MessageStatus.SKIPPED])
        .first()
      if (!told) return null
    }

    // A new order's tracking token is the database's default: not on the model yet.
    if (!order.publicToken) await order.refresh()
    const store = await Store.findOrFail(order.storeId)
    const values: Record<string, () => Promise<string> | string> = {
      cliente: () => templateText(order.customerName.split(' ')[0] || order.customerName, 40),
      numero: () => String(order.number),
      loja: () => templateText(store.name, 60),
      itens: async () => {
        const lines = await OrderItem.query().where('orderId', order.id).orderBy('id')
        const text = lines
          .map((line) => `${line.quantity}x ${line.displayName ?? line.name}`)
          .join(', ')
        return templateText(text, 400)
      },
      pagamento: () => paymentLabel(order),
      total: () => brl(order.total),
      // The live wait: the kitchen's queue and pace, plus frying.
      previsao: async () => waitPhrase(await this.waits.forOrder(order, store)),
    }
    const params: Record<string, string> = {}
    for (const param of bodyParams(notice.body)) params[param] = await values[param]()

    return await this.queue({
      storeId: order.storeId,
      orderId: order.id,
      kind: KIND[notice.kind],
      dedupKey: next.key,
      to: order.customerPhone,
      content: {
        type: 'template',
        name: notice.name,
        params,
        ...(notice.button && { urlSuffix: order.publicToken }),
      },
    })
  }

  /**
   * A row per message, at most once per key: a repeated change, a retried
   * request or a second webhook never sends it twice. A row already there
   * and still queued (its dispatch failed: Redis down) is dispatched again;
   * the job's dedup and `deliver`'s status check keep it to one send.
   */
  async queue(input: {
    storeId: string
    orderId?: string | null
    kind: MessageKind
    dedupKey: string
    to: string
    content: MessageContent
  }) {
    const [row] = await db
      .knexQuery()
      .table('whatsapp_messages')
      .insert({
        store_id: input.storeId,
        order_id: input.orderId ?? null,
        kind: input.kind,
        dedup_key: input.dedupKey,
        to: input.to,
        content: JSON.stringify(input.content),
        status: MessageStatus.QUEUED,
        created_at: new Date(),
        updated_at: new Date(),
      })
      .onConflict('dedup_key')
      .ignore()
      .returning('id')
    const message = row
      ? await WhatsAppMessage.findOrFail(row.id ?? row)
      : await WhatsAppMessage.findBy('dedupKey', input.dedupKey)
    if (!message || message.status !== MessageStatus.QUEUED) return null
    const { default: SendWhatsAppMessage } = await import('#jobs/send_whatsapp_message')
    await SendWhatsAppMessage.dispatchFor(message)
    return message
  }

  /**
   * A reply in a conversation (ADR 0030), sent right away so the replies of
   * a turn arrive in order: a row once per key (a turn run again sends
   * nothing twice), then `deliver`. Meta not answering leaves it to
   * `SendWhatsAppMessage`'s retries; anything else is recorded on the row.
   */
  async sendNow(input: {
    storeId: string
    orderId?: string | null
    conversationId?: string | null
    sentById?: string | null
    kind: MessageKind
    dedupKey: string
    to: string
    content: MessageContent
  }) {
    const [row] = await db
      .knexQuery()
      .table('whatsapp_messages')
      .insert({
        store_id: input.storeId,
        order_id: input.orderId ?? null,
        conversation_id: input.conversationId ?? null,
        sent_by_id: input.sentById ?? null,
        kind: input.kind,
        dedup_key: input.dedupKey,
        to: input.to,
        content: JSON.stringify(input.content),
        status: MessageStatus.QUEUED,
        created_at: new Date(),
        updated_at: new Date(),
      })
      .onConflict('dedup_key')
      .ignore()
      .returning('id')
    if (!row) {
      const existing = await WhatsAppMessage.findBy('dedupKey', input.dedupKey)
      if (existing) await this.resumeStuck(existing)
      return existing
    }
    const id = row.id ?? row
    try {
      await this.deliver(id)
    } catch (error) {
      const { default: SendWhatsAppMessage } = await import('#jobs/send_whatsapp_message')
      await SendWhatsAppMessage.dispatchFor(await WhatsAppMessage.findOrFail(id))
      logger.warn({ err: error, messageId: id }, 'WhatsApp reply left to the queue')
    }
    return await WhatsAppMessage.find(id)
  }

  /**
   * A conversation's reply that didn't go (failed or skipped), sent again
   * by someone of the team: back to queued once (a conditional update, so a
   * repeated request sends nothing twice), then sent like `sendNow`. True
   * when this call sent it again.
   */
  async retry(messageId: string) {
    const changed = await WhatsAppMessage.query()
      .where('id', messageId)
      .whereIn('status', [MessageStatus.FAILED, MessageStatus.SKIPPED])
      .update({ status: MessageStatus.QUEUED, errorCode: null, errorTitle: null })
    if (Number(Array.isArray(changed) ? changed[0] : changed) === 0) return false
    try {
      await this.deliver(messageId)
    } catch (error) {
      const { default: SendWhatsAppMessage } = await import('#jobs/send_whatsapp_message')
      await SendWhatsAppMessage.dispatchFor(await WhatsAppMessage.findOrFail(messageId))
      logger.warn({ err: error, messageId }, 'WhatsApp reply left to the queue')
    }
    return true
  }

  /**
   * A reply asked for again (same key). Still queued well after its own send
   * would have ended: that process died before handing it to Meta, so the
   * queue sends it.
   */
  async resumeStuck(message: WhatsAppMessage) {
    if (message.status !== MessageStatus.QUEUED) return
    if (message.createdAt > DateTime.now().minus({ seconds: STUCK_AFTER_SECONDS })) return
    const { default: SendWhatsAppMessage } = await import('#jobs/send_whatsapp_message')
    await SendWhatsAppMessage.dispatchFor(message)
  }

  /**
   * The job gave up: the row says why instead of staying queued. Meta's own
   * refusal (a rate limit kept answering) keeps its code, so the team reads
   * the reason; no answer at all (or a 5xx) is NO_ANSWER.
   */
  async giveUp(messageId: string, error: Error) {
    logger.warn({ err: error, messageId }, 'WhatsApp: gave up sending a message')
    const refused = error instanceof WhatsAppApiError && error.code !== null && error.status > 0
    await WhatsAppMessage.query()
      .where({ id: messageId, status: MessageStatus.QUEUED })
      .update({
        status: MessageStatus.FAILED,
        errorCode: refused ? error.code : null,
        errorTitle: refused ? (error.details || error.message).slice(0, 300) : NO_ANSWER,
      })
    // Conversas shows "Não enviada" and "Tentar de novo" at once (rule 4: after the write).
    const message = await WhatsAppMessage.find(messageId)
    if (message?.conversationId) {
      broadcastStoreEvent({
        type: 'conversation.changed',
        storeId: message.storeId,
        conversationId: message.conversationId,
      })
    }
  }

  /**
   * The panel's list: the store's last messages (no contents: codes are
   * never kept anyway), and today's count per status.
   */
  async recent(storeId: string, limit = 30) {
    // The attendant's replies are in the conversations, not in this log (ADR 0030).
    const rows = await WhatsAppMessage.query()
      .where('storeId', storeId)
      .whereNotIn('kind', CONVERSATION_KINDS)
      .preload('order', (order) => order.select('id', 'number', 'customerName'))
      .orderBy('createdAt', 'desc')
      .limit(limit)
    const startOfDay = DateTime.now().setZone(BUSINESS_TIMEZONE).startOf('day')
    const counts = await db
      .from('whatsapp_messages')
      .where('store_id', storeId)
      .whereNotIn('kind', CONVERSATION_KINDS)
      .where('created_at', '>=', startOfDay.toJSDate())
      .groupBy('status')
      .select('status')
      .count('* as total')
    const today = Object.fromEntries(
      Object.values(MessageStatus).map((status) => [
        status,
        Number(counts.find((row) => row.status === status)?.total ?? 0),
      ])
    ) as Record<MessageStatus, number>
    return {
      today,
      messages: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        to: row.to.replace(/^(\d{4})\d+(\d{4})$/, '$1•••••$2'),
        status: row.status,
        errorCode: row.errorCode,
        errorTitle: row.errorTitle,
        orderNumber: row.order?.number ?? null,
        customerName: row.order?.customerName ?? null,
        createdAt: row.createdAt.toISO()!,
        updatedAt: row.updatedAt.toISO()!,
      })),
    }
  }

  /**
   * Sends a queued message (the job). Throws only for what a retry may fix
   * (no answer, rate limits); anything else is recorded on the row.
   */
  async deliver(messageId: string) {
    const message = await WhatsAppMessage.find(messageId)
    if (!message || message.status !== MessageStatus.QUEUED) return

    const account = await WhatsAppAccount.findBy('storeId', message.storeId)
    if (!account || !account.isUsable) {
      await this.skip(message, 'WhatsApp desconectado')
      return
    }
    const content = message.content
    if (content.type === 'template' && !account.templateApproved(content.name)) {
      await this.skip(message, 'Modelo de mensagem não aprovado')
      return
    }
    if (content.type === 'code') {
      await this.skip(message, 'Código enviado na hora, nunca por fila')
      return
    }

    try {
      const result =
        content.type === 'template'
          ? await this.client.sendTemplate(account.accessToken, account.phoneNumberId, message.to, {
              name: content.name,
              language: TEMPLATE_LANGUAGE,
              components: templateComponents(content.params, content.urlSuffix),
            })
          : content.type === 'interactive'
            ? await this.client.sendInteractive(
                account.accessToken,
                account.phoneNumberId,
                message.to,
                content.interactive
              )
            : content.type === 'media'
              ? await this.client.sendMedia(
                  account.accessToken,
                  account.phoneNumberId,
                  message.to,
                  {
                    kind: content.kind,
                    id: content.mediaId,
                    caption: content.caption,
                    filename: content.filename,
                  },
                  content.replyTo?.wamid
                )
              : await this.client.sendText(
                  account.accessToken,
                  account.phoneNumberId,
                  message.to,
                  content.body,
                  content.replyTo?.wamid
                )
      message.wamid = result.messages?.[0]?.id ?? null
      message.status = MessageStatus.SENT
      message.sentAt = DateTime.now()
      await message.save()
    } catch (error) {
      if (error instanceof WhatsAppApiError && error.transient) throw error
      await this.fail(message, account, error)
    }
    await this.#phoneChangeOf(message)
  }

  /**
   * The store edited or deleted on its phone a message of a conversation
   * before we saved its wamid (coexistence's echoes): applied now, like one
   * that comes after (`applyPhoneChange`), and the screens told.
   */
  async #phoneChangeOf(message: WhatsAppMessage) {
    const wamid = message.wamid
    if (!wamid || !message.conversationId) return
    try {
      const pending = await pendingChange(message.storeId, wamid)
      if (!pending) return
      const conversationId = await db.transaction((trx) =>
        applyPhoneChange(trx, new WhatsAppConversationRepository(), message.storeId, pending)
      )
      await dropPendingChange(message.storeId, wamid)
      if (conversationId && conversationId !== 'missing') {
        broadcastStoreEvent({
          type: 'conversation.changed',
          storeId: message.storeId,
          conversationId,
        })
      }
    } catch (error) {
      logger.error({ err: error, messageId: message.id }, 'could not apply a change from the phone')
    }
  }

  /**
   * A login code (authentication template), sent while the customer waits.
   * Answers `sent`, or `unknown` when Meta didn't answer (timeout, 5xx): the
   * code may have reached the phone, so the caller keeps it valid. A
   * definite refusal throws (422: nothing to retry). The row keeps that it
   * was sent, never the code.
   */
  async sendCode(
    account: WhatsAppAccount,
    challengeId: string,
    to: string,
    code: string
  ): Promise<'sent' | 'unknown'> {
    const message = await WhatsAppMessage.create({
      storeId: account.storeId,
      kind: MessageKind.LOGIN_CODE,
      dedupKey: `login:${challengeId}:code`,
      to,
      content: { type: 'code', name: TEMPLATES.LOGIN_CODE },
      status: MessageStatus.QUEUED,
    })
    try {
      const result = await this.client.sendTemplate(
        account.accessToken,
        account.phoneNumberId,
        to,
        {
          name: TEMPLATES.LOGIN_CODE,
          language: TEMPLATE_LANGUAGE,
          components: codeComponents(code),
        }
      )
      message.wamid = result.messages?.[0]?.id ?? null
      message.status = MessageStatus.SENT
      message.sentAt = DateTime.now()
      await message.save()
      return 'sent'
    } catch (error) {
      if (error instanceof WhatsAppApiError && (error.status === 0 || error.status >= 500)) {
        message.errorTitle = 'A Meta não respondeu: o código pode ter chegado.'
        message.status = MessageStatus.SENT
        await message.save()
        return 'unknown'
      }
      await this.fail(message, account, error)
      if (error instanceof WhatsAppApiError && error.code === 131026) {
        throw new AppException(
          'Esse número não recebe mensagens no WhatsApp. Confira o número.',
          422,
          'E_WHATSAPP_UNDELIVERABLE'
        )
      }
      throw new AppException(
        'Não foi possível enviar o código agora. Entre pelo WhatsApp ou tente mais tarde.',
        422,
        'E_WHATSAPP_SEND'
      )
    }
  }

  /**
   * A message the store sent from its phone that Conversas doesn't keep
   * (`skipped`: to someone who never wrote, a reaction, the attendant off)
   * or keeps later (`parked`: it waits for the customer's message). Their
   * statuses aren't ours waiting to be saved: a skipped one's are dropped, a
   * parked one's wait with it (`applyParkedStatuses`). Kept 10 minutes,
   * past the 2 in which statuses are delivered again.
   */
  async rememberPhoneMessage(storeId: string, wamid: string, how: 'skipped' | 'parked') {
    await redis.set(
      phoneMessageKey(storeId, wamid),
      how,
      'EX',
      how === 'parked' ? PHONE_WAIT_SECONDS : 600
    )
  }

  /**
   * The statuses of a parked message of the phone, once it is saved: one at
   * a time (a status pushed meanwhile is taken too, by this or by
   * `applyStatus` itself, which looks for the row again after pushing).
   */
  async applyParkedStatuses(account: WhatsAppAccount, wamid: string) {
    const key = parkedStatusKey(account.storeId, wamid)
    // Each leaves the list once applied: one that fails stays for the next status.
    for (let item = await redis.lindex(key, 0); item; item = await redis.lindex(key, 0)) {
      await this.applyStatus(account, JSON.parse(item) as StatusUpdate)
      await redis.lrem(key, 1, item)
    }
  }

  /** A status webhook: moves the row forward (never back) and notes payment problems. */
  async applyStatus(account: WhatsAppAccount, update: StatusUpdate) {
    const message = await WhatsAppMessage.query()
      .where({ wamid: update.id, storeId: account.storeId })
      .first()
    if (!message) {
      // Meta can tell a status before our send has saved its wamid: a recent
      // one throws, so the webhook answers 500 and Meta delivers it again.
      // Older unknown ids are messages that aren't ours (the store's app),
      // and so are the phone's messages not kept (`rememberPhoneMessage`);
      // a parked one's wait for it.
      const phone = await redis.get(phoneMessageKey(account.storeId, update.id))
      if (phone === 'parked') {
        const key = parkedStatusKey(account.storeId, update.id)
        await redis
          .multi()
          .rpush(key, JSON.stringify(update))
          .expire(key, PHONE_WAIT_SECONDS)
          .exec()
        // Saved meanwhile: its statuses are applied now.
        const saved = await WhatsAppMessage.query()
          .where({ wamid: update.id, storeId: account.storeId })
          .first()
        if (saved) await this.applyParkedStatuses(account, update.id)
        return
      }
      const age = Date.now() / 1000 - Number(update.timestamp)
      if (Number.isFinite(age) && age < 120 && !phone) {
        throw new Error(`Status for a message not saved yet (${update.status})`)
      }
      return
    }

    const next =
      update.status === 'failed'
        ? MessageStatus.FAILED
        : update.status === 'played'
          ? MessageStatus.READ
          : (update.status as MessageStatus)
    if (!isAfter(next, message.status)) return

    message.status = next
    const error = update.errors?.[0]
    if (next === MessageStatus.FAILED && error) {
      message.errorCode = error.code
      message.errorTitle = (error.error_data?.details || error.message || error.title || '').slice(
        0,
        300
      )
      if (error.code === 131042 && !account.paymentIssueAt) {
        account.paymentIssueAt = DateTime.now()
        await account.save()
      }
    }
    await message.save()
    // Conversas shows the ticks of the conversation's messages (ADR 0030).
    if (message.conversationId) {
      broadcastStoreEvent({
        type: 'conversation.changed',
        storeId: message.storeId,
        conversationId: message.conversationId,
      })
    }

    // Something got through: the payment method is fine again.
    if (next === MessageStatus.DELIVERED && account.paymentIssueAt) {
      account.paymentIssueAt = null
      await account.save()
    }
  }

  private async skip(message: WhatsAppMessage, reason: string) {
    message.status = MessageStatus.SKIPPED
    message.errorTitle = reason
    await message.save()
  }

  private async fail(message: WhatsAppMessage, account: WhatsAppAccount, error: unknown) {
    message.status = MessageStatus.FAILED
    if (error instanceof WhatsAppApiError) {
      message.errorCode = error.code
      message.errorTitle = (error.details || error.message).slice(0, 300)
      await this.accounts.noteFailure(account, error)
    } else {
      logger.error({ err: error, messageId: message.id }, 'could not send a WhatsApp message')
      message.errorTitle = 'Erro interno'
    }
    await message.save()
  }
}

const phoneMessageKey = (storeId: string, wamid: string) =>
  `whatsapp:phone-message:${storeId}:${wamid}`

const parkedStatusKey = (storeId: string, wamid: string) =>
  `whatsapp:phone-message-statuses:${storeId}:${wamid}`
