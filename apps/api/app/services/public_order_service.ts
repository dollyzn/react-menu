import { inject } from '@adonisjs/core'
import type { Infer } from '@vinejs/vine/types'
import AppException from '#exceptions/app_exception'
import OrderChannel from '#enums/order_channel'
import OrderStatus from '#enums/order_status'
import ExpireUnpaidOrder from '#jobs/expire_unpaid_order'
import NotifyOrderReady from '#jobs/notify_order_ready'
import type Order from '#models/order'
import type Store from '#models/store'
import { assertNotOver } from '#orders/guards'
import { ACTIVE_STATUSES } from '#orders/order_state'
import { publicOrder, publicOrderSummary, type WhatsAppFollow } from '#orders/public_order'
import OrderRepository from '#repositories/order_repository'
import OrderService from '#services/order_service'
import PaymentService from '#services/payment_service'
import PushService from '#services/push_service'
import WaitTimeService from '#services/wait_time_service'
import WhatsAppAccountService from '#services/whatsapp_account_service'
import { windowOpen } from '#whatsapp/notices'
import { followLink } from '#whatsapp/present'
import type {
  publicOrderValidator,
  publicPaymentValidator,
  publicQuoteValidator,
} from '#validators/order'

/**
 * A customer's order seen from the outside (no login): placed on the menu,
 * followed and paid on its tracking page by its public token. Every answer
 * is the order as that page shows it.
 */
@inject()
export default class PublicOrderService {
  constructor(
    private orders: OrderService,
    private orderRepo: OrderRepository,
    private payments: PaymentService,
    private push: PushService,
    private waits: WaitTimeService,
    private whatsapp: WhatsAppAccountService
  ) {}

  /**
   * An online order; it is paid next, on its tracking page. A repeated key
   * answers the order it created, even if the method was turned off since.
   */
  async place(
    store: Store,
    input: Infer<typeof publicOrderValidator>,
    idempotencyKey: string | undefined,
    /** The WhatsApp attendant's order: followed there at once (ADR 0025). */
    options: { whatsappFollowing?: boolean } = {}
  ) {
    const order = await this.orders.create(
      store.id,
      { ...input, channel: OrderChannel.ONLINE, idempotencyKey, ...options },
      undefined,
      { assertNew: (locked) => this.payments.assertCheckoutMethod(locked, input.paymentMethod) }
    )
    // Not paid in time: cancelled automatically (scheduled once per order).
    if (order.status === OrderStatus.PENDING_PAYMENT) await ExpireUnpaidOrder.scheduleFor(order)
    await order.load('history')
    return await this.present(order, store)
  }

  /** The bag's totals before placing it: the same pricing as `place`. */
  async quote(store: Store, input: Infer<typeof publicQuoteValidator>) {
    // The coupon's rules about the phone's past orders are left to the order:
    // anyone may type any phone here (see `CouponService.redeem`).
    return await this.orders.quote(
      store,
      { ...input, channel: OrderChannel.ONLINE },
      { checkCustomer: false }
    )
  }

  async show(token: string) {
    const order = await this.orderRepo.findByToken(token)
    return await this.present(order, order.store)
  }

  /** Live status of the orders this device placed. */
  async lookup(tokens: string[]) {
    const orders = await this.orderRepo.findManyByToken(tokens)
    return orders.map((order) => publicOrderSummary(order, order.store))
  }

  /** Pays an order waiting for payment: Pix QR code or a tokenized card. */
  async pay(
    token: string,
    input: Infer<typeof publicPaymentValidator>,
    idempotencyKey: string | undefined
  ) {
    const order = await this.orderRepo.findByToken(token)
    await this.payments.pay(order, order.store, {
      ...input,
      // Scoped to the order: the same browser key never pays another order.
      idempotencyKey: idempotencyKey ? `${order.id}:${idempotencyKey}` : undefined,
    })
    return await this.show(token)
  }

  /** The payer finished the bank's challenge: the attempt read again from the gateway. */
  async syncPayment(token: string) {
    const order = await this.orderRepo.findByToken(token)
    await this.payments.sync(order, order.store)
    return await this.show(token)
  }

  /** Development fake gateway: approves the pending Pix. */
  async simulatePayment(token: string) {
    const order = await this.orderRepo.findByToken(token)
    await this.payments.simulateApproval(order)
    return await this.show(token)
  }

  /**
   * "Avise quando ficar pronto": this browser (its Firebase Installation ID)
   * gets a push when the order is ready. Repeating it is harmless.
   */
  async subscribeReady(token: string, fid: string) {
    const order = await this.orderRepo.findByToken(token)
    assertNotOver(order)
    if (!this.push.isEnabled) {
      // 409, not 503: it is the server's configuration, not a hiccup to retry.
      throw new AppException('Notificações indisponíveis nesta loja.', 409, 'E_PUSH_DISABLED')
    }
    await this.push.subscribeToOrder(order.id, fid)
    // It may have turned ready between the read above and the insert, when
    // the kitchen found no subscription to tell: tell it now (once per
    // `readyAt`: the job's dedup and `ready_notified_at`).
    await order.refresh()
    const told = order.readyNotifiedAt && order.readyAt && order.readyNotifiedAt >= order.readyAt
    if (order.status === OrderStatus.READY && order.readyAt && !told) {
      await NotifyOrderReady.dispatchFor(order)
    }
  }

  async unsubscribeReady(token: string, fid: string) {
    const order = await this.orderRepo.findByToken(token)
    await this.push.unsubscribeFromOrder(order.id, fid)
  }

  /** The order as its tracking page shows it: checkout state, its live wait and WhatsApp. */
  private async present(order: Order, store: Store) {
    return publicOrder(
      order,
      store,
      {
        payment: await this.payments.latestFor(order),
        methods: this.payments.onlineMethods(store),
      },
      await this.waits.forOrder(order, store),
      await this.follow(order)
    )
  }

  /**
   * "Acompanhar pelo WhatsApp" (ADR 0025): offered while the order is in
   * progress, has a phone and isn't a partner's sale (the message finds it
   * by the number), when the store sends notices.
   */
  private async follow(order: Order): Promise<WhatsAppFollow> {
    const inProgress = [OrderStatus.PENDING_PAYMENT, ...ACTIVE_STATUSES].includes(
      order.status as (typeof ACTIVE_STATUSES)[number]
    )
    if (!inProgress || !order.customerPhone || order.channel === OrderChannel.PARTNER) return null
    const link = followLink(await this.whatsapp.forStore(order.storeId))
    return link ? { link, following: windowOpen(order.whatsappFollowedAt) } : null
  }
}
