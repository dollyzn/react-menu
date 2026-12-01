import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import OrderChannel from '#enums/order_channel'
import OrderStatus from '#enums/order_status'
import {
  broadcastOrderTracking,
  broadcastPartnerEvent,
  broadcastStoreEvent,
} from '#helpers/realtime'
import NotifyOrderReady from '#jobs/notify_order_ready'
import type Order from '#models/order'
import type OrderCancelRequest from '#models/order_cancel_request'
import type User from '#models/user'
import NotificationService from '#services/notification_service'
import PushService from '#services/push_service'
import WhatsAppMessageService from '#services/whatsapp_message_service'

/**
 * What follows an order change once it is committed (rule 4 in AGENTS.md):
 * realtime hints for staff, the customer and the partner, the customer's
 * push and WhatsApp notices, and staff notifications. Best effort: the
 * change is saved, so a failure here is logged, never a 500.
 */
@inject()
export default class OrderEventsService {
  constructor(
    private notifications: NotificationService,
    private push: PushService,
    private whatsapp: WhatsAppMessageService
  ) {}

  /** After commit: realtime hints for staff and the customer, and staff notifications. */
  async afterChange(
    order: Order,
    options: { type?: 'order.created' | 'order.updated'; notifyStaff?: boolean } = {}
  ) {
    const type = options.type ?? 'order.updated'
    broadcastStoreEvent({ type, storeId: order.storeId, orderId: order.id, status: order.status })
    broadcastOrderTracking(order.publicToken, {
      type: 'order.updated',
      status: order.status,
      paymentStatus: order.paymentStatus,
    })
    await this.customerAlerts(order)
    if (order.partnerId) await this.partnerAlerts(order)

    // Staff are notified once an online order actually needs work (POS
    // orders were entered by the staff themselves).
    if (options.notifyStaff && order.channel === OrderChannel.ONLINE) {
      try {
        // A plain query: on a model query the sum's alias never reached $extras
        // (every notification said "0 itens").
        const items = await db
          .from('order_items')
          .where('order_id', order.id)
          .sum('quantity as total')
          .first()
        await this.notifications.notifyStoreMembers(order.storeId, 'order.received', {
          storeId: order.storeId,
          orderNumber: order.number,
          customerName: order.customerName,
          itemsCount: Number(items?.total ?? 0),
        })
      } catch (error) {
        logger.warn({ err: error, orderId: order.id }, 'could not notify the staff of an order')
      }
    }
  }

  /**
   * Something around the order changed, not the order itself (a cancellation
   * request answered): the store's boards and the partner's screens refetch.
   */
  boardsChanged(order: Order) {
    broadcastStoreEvent({
      type: 'order.updated',
      storeId: order.storeId,
      orderId: order.id,
      status: order.status,
    })
    if (order.partnerId) this.partnerOrdersChanged(order)
  }

  /** A partner's order changed: their screens refetch. */
  partnerOrdersChanged(order: Order) {
    broadcastPartnerEvent({
      type: 'partner.orders.changed',
      storeId: order.storeId,
      partnerId: order.partnerId!,
      orderId: order.id,
    })
  }

  /**
   * Whoever asked to cancel is told the decision: approved when the order
   * was cancelled (by their request, the board or the expiry), or refused.
   */
  async tellRequesters(
    order: Order,
    requests: OrderCancelRequest[],
    actor?: User,
    decision: { approved: boolean; note: string | null } = { approved: true, note: null }
  ) {
    for (const request of requests) {
      if (!request.requestedById) continue
      try {
        await this.notifications.notify(
          'order.cancel_decided',
          {
            storeId: order.storeId,
            orderNumber: order.number,
            approved: decision.approved,
            decidedBy: actor ? (actor.name ?? actor.email) : 'A loja',
            note: decision.note,
          },
          { userIds: [request.requestedById], storeId: order.storeId }
        )
      } catch (error) {
        logger.warn({ err: error, orderId: order.id }, 'could not tell who asked to cancel')
      }
    }
  }

  /**
   * The customer's "avise quando ficar pronto" (push on the tracking page):
   * sent once the order is ready, forgotten once it is over.
   */
  private async customerAlerts(order: Order) {
    // Best effort: the change is already committed; a queue or DB hiccup here
    // must not answer 500 nor skip the rest of the post-commit work.
    try {
      // WhatsApp notice (ADR 0025): once per state, when the customer asked.
      await this.whatsapp.queueOrderNotice(order)
    } catch (error) {
      logger.warn({ err: error, orderId: order.id }, 'could not queue the WhatsApp notice')
    }
    try {
      if (order.status === OrderStatus.COMPLETED || order.status === OrderStatus.CANCELLED) {
        await this.push.forgetOrder(order.id)
        return
      }
      if (order.status !== OrderStatus.READY || !order.readyAt) return
      if (order.readyNotifiedAt && order.readyNotifiedAt >= order.readyAt) return
      if (await this.push.hasOrderSubscriptions(order.id)) await NotifyOrderReady.dispatchFor(order)
    } catch (error) {
      logger.warn({ err: error, orderId: order.id }, 'could not handle the customer ready alert')
    }
  }

  /**
   * A partner's order changed: their screens refetch; ready and handed over
   * are told (`OrderService.transition` leaves `$extras.partnerAlert`).
   */
  private async partnerAlerts(order: Order) {
    this.partnerOrdersChanged(order)
    const alert = order.$extras.partnerAlert as OrderStatus | undefined
    if (alert !== order.status) return
    delete order.$extras.partnerAlert
    try {
      await this.notifications.notifyPartnerMembers(
        order.storeId,
        order.partnerId!,
        alert === OrderStatus.READY ? 'partner.order_ready' : 'partner.order_handed_over',
        { storeId: order.storeId, orderNumber: order.number, customerName: order.customerName }
      )
    } catch (error) {
      logger.warn({ err: error, orderId: order.id }, 'could not notify the partner')
    }
  }
}
