import { inject } from '@adonisjs/core'
import env from '#start/env'
import { DateTime } from 'luxon'
import OrderChannel from '#enums/order_channel'
import OrderStatus from '#enums/order_status'
import PaymentMethod from '#enums/payment_method'
import PaymentStatus from '#enums/payment_status'
import { waitPhrase } from '#kitchen/wait_estimate'
import { phoneFromWaId, phoneVariants } from '#helpers/phone'
import type Order from '#models/order'
import OrderItem from '#models/order_item'
import type Store from '#models/store'
import type WhatsAppAccount from '#models/whatsapp_account'
import { MessageKind } from '#models/whatsapp_message'
import OrderRepository from '#repositories/order_repository'
import StoreRepository from '#repositories/store_repository'
import WhatsAppMessageRepository from '#repositories/whatsapp_message_repository'
import WaitTimeService from '#services/wait_time_service'
import WhatsAppAccountService from '#services/whatsapp_account_service'
import WhatsAppMessageService from '#services/whatsapp_message_service'
import {
  answerReply,
  freeNotice,
  type NoticeFacts,
  noticePayloads,
  parseNoticePayload,
  windowOpen,
} from '#whatsapp/notice_texts'
import { bodyParams, noticeOf, type NoticeKind, templateText } from '#whatsapp/templates'
import type { InboundMessage } from '#whatsapp/webhook'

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

const firstName = (name: string) => name.split(' ')[0] || name

/**
 * Order notices by WhatsApp (ADR 0025), asked first: the "received" notice
 * asks whether the customer wants the others (quick replies Sim / Não);
 * only "Sim" turns them on, and the tap opens the 24-hour window, inside
 * which they go as free text (laid out, and free). Outside it they are the
 * templates. A store whose question template isn't approved yet sends the
 * plain "received" and every notice, as before (the order isn't asked).
 */
@inject()
export default class WhatsAppNoticeService {
  constructor(
    private accounts: WhatsAppAccountService,
    private messages: WhatsAppMessageService,
    private repo: WhatsAppMessageRepository,
    private orders: OrderRepository,
    private stores: StoreRepository,
    private waits: WaitTimeService
  ) {}

  /**
   * After an order changed (committed): queues the notice its new state
   * calls for, when the customer asked for them (and, when asked first,
   * said "Sim") and the store can send it. Returns the message, or null.
   */
  async queueOrderNotice(order: Order) {
    if (!order.whatsappOptIn || order.channel !== OrderChannel.ONLINE || !order.customerPhone) {
      return null
    }
    const next = orderNotice(order)
    if (!next) return null
    const notice = noticeOf(next.notice)
    // The answer as saved now: a "Sim" tapped while this change ran counts.
    const answer = await this.orders.noticesAnswerInStore(order.storeId, order.id)
    // Asked first: nothing after the question until "Sim".
    if (notice.kind !== 'received' && answer.notices && answer.notices !== 'yes') return null

    const account = await this.accounts.forStore(order.storeId)
    if (!account || !account.isUsable || !account.notifyOrders) return null
    if (!account.noticeOn(notice.kind)) return null
    // "Cancelado" only for an order the customer was told was received: an
    // unpaid Pix left to expire was never confirmed, and each notice is paid.
    if (notice.kind === 'cancelled') {
      if (!(await this.repo.toldInStore(order.storeId, `order:${order.id}:received`))) return null
    }

    // A new order's tracking token is the database's default: not on the model yet.
    if (!order.publicToken) await order.refresh()
    const store = await this.stores.requireById(order.storeId)

    // Inside the window their "Sim" opened: free text, laid out.
    if (answer.notices === 'yes' && windowOpen(answer.answeredAt)) {
      const reply = freeNotice(notice.kind, await this.facts(order, store))
      if (reply) {
        return await this.messages.queue({
          storeId: order.storeId,
          orderId: order.id,
          kind: KIND[notice.kind],
          dedupKey: next.key,
          to: order.customerPhone,
          content: reply,
        })
      }
    }

    // The template: the question when the store has it approved, else the plain one.
    // Asked only by the message that goes now: an order whose "received" already
    // went (the plain one, before the question was approved) is never asked.
    const ask =
      Boolean(notice.quickReplies && account.templateApproved(notice.name)) &&
      !(await this.repo.existsInStore(order.storeId, next.key))
    const template =
      account.templateApproved(notice.name) && (ask || !notice.quickReplies)
        ? notice
        : notice.fallback && account.templateApproved(notice.fallback.name)
          ? notice.fallback
          : null
    if (!template) return null
    if (ask) await this.orders.markNoticesAskedInStore(order.storeId, order.id)

    const params = await this.params(template.body, order, store)
    return await this.messages.queue({
      storeId: order.storeId,
      orderId: order.id,
      kind: KIND[notice.kind],
      dedupKey: next.key,
      to: order.customerPhone,
      content: {
        type: 'template',
        name: template.name,
        params,
        ...(template === notice && notice.button && { urlSuffix: order.publicToken }),
        ...(ask && { payloads: noticePayloads(order.id) }),
      },
    })
  }

  /**
   * A tap on the question's quick replies (a `button` message with our
   * payload): their answer on the order, a reply inside the window it
   * opened, and, after "Sim", the notice of where the order is now (it may
   * have moved meanwhile). True when it was one of ours: the webhook hands
   * nothing more to the attendant. A tap on another phone's order, or on an
   * order never asked, is ignored.
   */
  async answer(account: WhatsAppAccount, message: InboundMessage) {
    if (message.type !== 'button') return false
    const parsed = parseNoticePayload(message.button?.payload)
    if (!parsed) return false
    const phone = message.from ? phoneFromWaId(message.from) : null
    if (!phone || !account.isUsable) return true

    const at = DateTime.fromSeconds(Number(message.timestamp) || Date.now() / 1000)
    const order = await this.orders.answerNoticesInStore(
      account.storeId,
      parsed.orderId,
      phoneVariants(phone),
      parsed.answer,
      at
    )
    if (!order) return true

    const store = await this.stores.requireById(order.storeId)
    await this.messages.sendNow({
      storeId: order.storeId,
      orderId: order.id,
      conversationId: null,
      sentById: null,
      kind: MessageKind.NOTICE_ANSWER,
      // Once per tap (Meta delivering it again sends nothing twice).
      dedupKey: `notice-answer:${message.id}`,
      to: order.customerPhone!,
      content: answerReply(parsed.answer, await this.facts(order, store)),
    })
    if (parsed.answer === 'yes' && order.status !== OrderStatus.RECEIVED) {
      await this.queueOrderNotice(order)
    }
    return true
  }

  /** The order as the free texts tell it. */
  private async facts(order: Order, store: Store): Promise<NoticeFacts> {
    const lines = await OrderItem.query().where('orderId', order.id).orderBy('id')
    return {
      customer: firstName(order.customerName),
      number: order.number,
      store: store.name,
      items: lines.map((line) => `${line.quantity}x ${line.displayName ?? line.name}`),
      total: brl(order.total),
      wait: waitPhrase(await this.waits.forOrder(order, store)),
      trackingUrl: `${env.get('FRONTEND_URL').replace(/\/$/, '')}/pedido/${order.publicToken}`,
    }
  }

  /** A template body's named parameters, filled from the order. */
  private async params(body: string, order: Order, store: Store) {
    const values: Record<string, () => Promise<string> | string> = {
      cliente: () => templateText(firstName(order.customerName), 40),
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
    for (const param of bodyParams(body)) params[param] = await values[param]()
    return params
  }
}
