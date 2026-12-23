import { inject } from '@adonisjs/core'
import env from '#start/env'
import { DateTime } from 'luxon'
import OrderStatus from '#enums/order_status'
import { broadcastOrderTracking } from '#helpers/realtime'
import { waitPhrase } from '#kitchen/wait_estimate'
import { phoneFromWaId, phoneVariants } from '#helpers/phone'
import type Order from '#models/order'
import type Store from '#models/store'
import type WhatsAppAccount from '#models/whatsapp_account'
import { MessageKind } from '#models/whatsapp_message'
import OrderRepository from '#repositories/order_repository'
import WhatsAppMessageRepository from '#repositories/whatsapp_message_repository'
import StoreRepository from '#repositories/store_repository'
import WaitTimeService from '#services/wait_time_service'
import WhatsAppAccountService from '#services/whatsapp_account_service'
import WhatsAppMessageService from '#services/whatsapp_message_service'
import {
  followReply,
  isFollowRequest,
  noOrderReply,
  noticeReply,
  type NoticeFacts,
  type NoticeKind,
  windowOpen,
} from '#whatsapp/notices'
import type { InboundMessage } from '#whatsapp/webhook'

const KIND: Record<NoticeKind, MessageKind> = {
  preparing: MessageKind.ORDER_PREPARING,
  ready: MessageKind.ORDER_READY,
  completed: MessageKind.ORDER_COMPLETED,
  cancelled: MessageKind.ORDER_CANCELLED,
}

/** Which notice an order's current state calls for, and its dedup key. */
function orderNotice(order: Order): { notice: NoticeKind; key: string } | null {
  switch (order.status) {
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

const firstName = (name: string) => name.split(' ')[0] || name

/**
 * Order notices by WhatsApp (ADR 0025), asked for by the customer: their
 * "Quero acompanhar meu pedido" (the tracking page's button writes it)
 * follows their orders in progress, found by the number it came from, and
 * opens the 24-hour window inside which the notices go as free text. No
 * templates: nobody who didn't write gets a message, and the store pays
 * nothing for them.
 */
@inject()
export default class WhatsAppNoticeService {
  constructor(
    private accounts: WhatsAppAccountService,
    private messages: WhatsAppMessageService,
    private orders: OrderRepository,
    private stores: StoreRepository,
    private waits: WaitTimeService,
    private sent: WhatsAppMessageRepository
  ) {}

  /**
   * After an order changed (committed): queues the notice its new state
   * calls for, when the customer follows it and the window their message
   * opened is still open, and the store sends that notice. The message, or
   * null.
   */
  async queueOrderNotice(order: Order) {
    if (!order.customerPhone) return null
    const next = orderNotice(order)
    if (!next) return null
    // As saved now: a message that came while this change ran counts.
    const followed = await this.orders.followOfInStore(order.storeId, order.id)
    if (!windowOpen(followed.at)) return null

    const account = await this.accounts.forStore(order.storeId)
    if (!account?.sendsNotices) return null
    if (!account.noticeOn(next.notice)) return null
    if (
      next.notice === 'cancelled' &&
      (await this.orders.cancelledUnpaidInStore(order.storeId, order.id))
    ) {
      return null
    }

    const store = await this.stores.requireById(order.storeId)
    return await this.messages.queue({
      storeId: order.storeId,
      orderId: order.id,
      kind: KIND[next.notice],
      dedupKey: next.key,
      // The id that wrote (it opened the window), else the order's phone.
      to: followed.waId ?? order.customerPhone,
      content: noticeReply(next.notice, await this.facts(order, store)),
    })
  }

  /**
   * "Quero acompanhar meu pedido" (a short text with those words): their
   * orders in progress at the store, by the number it came from, are
   * followed, each answered at once with the order laid out, then the
   * notice of where it is now (it may have moved already). None found: a
   * reply says so. True when it was such a message: the webhook doesn't
   * run the attendant on it. A store not sending notices (off, or every
   * notice off) leaves it to the attendant.
   */
  async follow(account: WhatsAppAccount, message: InboundMessage) {
    if (message.type !== 'text' || !isFollowRequest(message.text?.body)) return false
    if (!account.sendsNotices) return false
    const waId = message.from
    const phone = waId ? phoneFromWaId(waId) : null
    if (!waId || !phone) return false

    const at = DateTime.fromSeconds(Number(message.timestamp) || Date.now() / 1000)
    const from = { at, waId }

    // Meta delivering the message again (our 500 on another item, a timeout,
    // its own retry): answered once, whatever the orders became since (an
    // order handed over meanwhile must not read "no order found"). What the
    // first delivery may have left undone is done again: following the
    // orders it answered and their notice, both safe to repeat.
    const answered = await this.sent.followRepliesInStore(account.storeId, message.id)
    if (answered.length > 0) {
      const ids = answered.flatMap((row) => (row.orderId ? [row.orderId] : []))
      for (const order of await this.orders.markFollowedInStore(account.storeId, ids, from)) {
        await this.queueOrderNotice(order)
      }
      return true
    }

    const store = await this.stores.requireById(account.storeId)
    const orders = await this.orders.followableInStore(account.storeId, phoneVariants(phone), at)
    if (orders.length === 0) {
      await this.reply(account, message, null, noOrderReply(store.name))
      return true
    }
    for (const order of orders) {
      // Answered first: an order is followed only once its answer is saved.
      await this.reply(account, message, order, followReply(await this.facts(order, store)))
      const [followed] = await this.orders.markFollowedInStore(account.storeId, [order.id], from)
      if (!followed) continue
      // The tracking page shows it followed (rule 4: a hint, after the write).
      broadcastOrderTracking(followed.publicToken, {
        type: 'order.updated',
        status: followed.status,
        paymentStatus: followed.paymentStatus,
      })
      // Read after following: the notice is of where the order is now.
      await this.queueOrderNotice(followed)
    }
    return true
  }

  /** Sent at once (the customer is waiting), once per message and order. */
  private async reply(
    account: WhatsAppAccount,
    message: InboundMessage,
    order: Order | null,
    content: Awaited<ReturnType<typeof followReply>>
  ) {
    await this.messages.sendNow({
      storeId: account.storeId,
      orderId: order?.id ?? null,
      conversationId: null,
      sentById: null,
      kind: MessageKind.ORDER_FOLLOW,
      // Meta delivering the message again sends nothing twice.
      dedupKey: `follow:${message.id}:${order?.id ?? 'none'}`,
      // The id that wrote: inside its window, whatever the order's phone.
      to: message.from!,
      content,
    })
  }

  /** The order as the texts tell it. */
  private async facts(order: Order, store: Store): Promise<NoticeFacts> {
    const lines = await this.orders.linesInStore(order.storeId, order.id)
    const kitchen = order.status !== OrderStatus.PENDING_PAYMENT
    return {
      customer: firstName(order.customerName),
      number: order.number,
      store: store.name,
      items: lines.map((line) => `${line.quantity}x ${line.displayName ?? line.name}`),
      total: brl(order.total),
      wait: kitchen ? waitPhrase(await this.waits.forOrder(order, store)) : null,
      trackingUrl: `${env.get('FRONTEND_URL').replace(/\/$/, '')}/pedido/${order.publicToken}`,
    }
  }
}
