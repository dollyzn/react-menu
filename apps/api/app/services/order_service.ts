import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import type { OrderLineInput } from '@react-menu/contracts'
import AppException from '#exceptions/app_exception'
import CancelRequestStatus from '#enums/cancel_request_status'
import type CounterPaymentMethod from '#enums/counter_payment_method'
import OrderChannel from '#enums/order_channel'
import OrderStatus from '#enums/order_status'
import PaymentMethod from '#enums/payment_method'
import PaymentStatus from '#enums/payment_status'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { brl, money } from '#helpers/money'
import Customer from '#models/customer'
import Item from '#models/item'
import Order from '#models/order'
import OrderCancelRequest from '#models/order_cancel_request'
import OrderItem from '#models/order_item'
import OrderItemAddon from '#models/order_item_addon'
import OrderReceipt from '#models/order_receipt'
import OrderStatusHistory from '#models/order_status_history'
import Payment from '#models/payment'
import Store from '#models/store'
import type User from '#models/user'
import { orderFlow } from '#orders/flow'
import {
  assertDiscardable,
  assertDiscountable,
  alreadyPaid,
  assertExpected,
  assertInQueue,
  assertNotPartnerOrder,
  customerPhone,
  inBatchCharge,
} from '#orders/guards'
import { ACTIVE_STATUSES, canTransition } from '#orders/order_state'
import {
  linesTotal,
  priceLine,
  promotionSavings,
  stockLines,
  type PricedLine,
  withBundles,
} from '#orders/pricing'
import type { PromotionRule } from '#discounts/promotions'
import {
  assertManualDiscountAllowed,
  manualDiscountAmount,
  orderTotals,
  surchargeAmount,
  withLineDiscounts,
  type ManualDiscountInput,
  type SurchargeInput,
} from '#discounts/manual'
import type Coupon from '#models/coupon'
import CouponService from '#services/coupon_service'
import PromotionService from '#services/promotion_service'
import { commissionFor } from '#partners/commission'
import OrderRepository from '#repositories/order_repository'
import InventoryService from '#services/inventory_service'
import OrderEventsService from '#services/order_events_service'
import { sellsItem } from '#partners/catalog'
import PartnerService from '#services/partner_service'
import KitchenRepository from '#repositories/kitchen_repository'

export type CreateOrderInput = {
  channel: OrderChannel
  customer: { name: string; phone?: string | null }
  paymentMethod: PaymentMethod
  /** POS: paid at the counter as the order was sent (cash, Pix, credit, debit). */
  counterMethod?: CounterPaymentMethod | null
  /**
   * POS: about to be charged on the card machine. With the store's
   * `pointKitchenAfterPayment`, it waits for the approval (`pending_payment`)
   * instead of going to the kitchen at once.
   */
  payOnMachine?: boolean
  /** POS: "Pagar depois" (fiado): handed over unpaid, settled another day; needs a phone. */
  payLater?: boolean
  lines: OrderLineInput[]
  notes?: string | null
  /** From the Idempotency-Key header: a retry returns the same order. */
  idempotencyKey?: string | null
  /**
   * Channel `partner` (ADR 0024): who sells it. Only what the partner may
   * sell, never into the store's customers, and held from the kitchen until
   * paid on the partner's machine.
   */
  partnerId?: string
  /**
   * Placed by the WhatsApp attendant (ADR 0030): the customer is writing to
   * the store, so the order is followed there at once (ADR 0025), on this
   * WhatsApp id.
   */
  whatsappFollowing?: string
} & OrderDiscounts

/** What the staff change by hand of an order's total: null takes it off, left out stays. */
export type OrderAdjustment = {
  discount?: ManualDiscountInput | null
  surcharge?: SurchargeInput | null
}

/**
 * What changes a new order's money besides the promotions (ADR 0029): a
 * coupon and, at the POS, a discount by hand (on the order, and on lines
 * through `lines[].discount`) and a surcharge. `manager` decides the
 * discounts' limit.
 */
export type OrderDiscounts = {
  couponCode?: string | null
  discount?: ManualDiscountInput | null
  surcharge?: SurchargeInput | null
  manager?: boolean
  /** POS paid as sent: the total the cashier showed and took (409 when it differs). */
  expectedTotal?: number
}

/** The quote's input: an order not placed yet. */
export type QuoteInput = OrderDiscounts & {
  channel: OrderChannel
  lines: OrderLineInput[]
  phone?: string | null
}

@inject()
export default class OrderService {
  constructor(
    private orders: OrderRepository,
    private events: OrderEventsService,
    private inventory: InventoryService,
    private partners: PartnerService,
    private kitchen: KitchenRepository,
    private promotions: PromotionService,
    private coupons: CouponService
  ) {}

  /**
   * Creates an order from what the customer chose. Prices, availability and
   * add-on validity always come from the current menu, never from the client.
   * `assertNew` runs the caller's own checks on the locked store, only when
   * the order is really new (a repeated key returns the existing one).
   */
  async create(
    storeId: string,
    input: CreateOrderInput,
    actor?: User,
    options: { assertNew?: (store: Store) => void } = {}
  ) {
    const key = input.idempotencyKey || null
    const result = await db.transaction(async (trx) => {
      // Locks the store row: serializes daily numbering for concurrent orders,
      // and makes the idempotency check below race-free.
      const store = await Store.query({ client: trx })
        .where('id', storeId)
        .forUpdate()
        .firstOrFail()

      if (key) {
        const existing = await Order.query({ client: trx })
          .where({ storeId, idempotencyKey: key })
          .first()
        if (existing) return { order: existing, replayed: true }
      }
      options.assertNew?.(store)
      this.assertCanOrder(store, input)
      const partner = await this.lockPartner(store, input, trx)

      const phone = customerPhone(input.customer.phone)
      const pricing = await this.priceOrder(store, { ...input, phone }, trx)
      const { priced, subtotal, total } = pricing
      if (partner) {
        const catalog = await this.partners.catalog(partner, trx)
        const refused = priced.find(
          (line) => !sellsItem(catalog, { id: line.item.id, categoryId: line.item.categoryId })
        )
        if (refused) {
          throw new AppException(
            `${refused.item.name} não está no cardápio do parceiro.`,
            422,
            'E_NOT_FOR_PARTNER'
          )
        }
      }
      await this.inventory.assertStock(store, stockLines(priced), trx)
      // Paid as sent (or sent as a courtesy): what the cashier showed must still be the total.
      if (input.counterMethod || input.expectedTotal !== undefined) {
        assertExpected(total, input.expectedTotal)
      }

      // Nothing to pay: paid at once and to the kitchen. A partner's sale
      // always waits for its machine (partners get no discounts, ADR 0024).
      const free = total <= 0 && input.channel !== OrderChannel.PARTNER
      const flow = orderFlow(input, store, phone, free)
      // A partner's customers aren't the store's (ADR 0024).
      const customer =
        phone && !partner
          ? await Customer.forOrder(storeId, phone, input.customer.name, {
              rename: input.channel !== OrderChannel.ONLINE,
              client: trx,
            })
          : null

      const businessDate = DateTime.now().setZone(BUSINESS_TIMEZONE).startOf('day')
      const last = await Order.query({ client: trx })
        .where({ storeId })
        .where('business_date', businessDate.toISODate()!)
        .max('number as max')
        .first()

      const created = await Order.create(
        {
          storeId,
          number: Number(last?.$extras.max ?? 0) + 1,
          businessDate,
          customerId: customer?.id ?? null,
          customerName: input.customer.name,
          customerPhone: phone,
          channel: input.channel,
          whatsappFollowedAt: input.whatsappFollowing ? DateTime.now() : null,
          whatsappWaId: input.whatsappFollowing ?? null,
          status: OrderStatus.PENDING_PAYMENT,
          paymentMethod: input.paymentMethod,
          ...(input.counterMethod || free
            ? {
                paymentStatus: PaymentStatus.PAID,
                // Nothing was received for a free order: no method to record.
                counterMethod: free ? null : input.counterMethod,
                paidAt: DateTime.now(),
                paidById: actor?.id ?? null,
                amountPaid: total,
              }
            : { paymentStatus: PaymentStatus.PENDING, amountPaid: 0 }),
          ...(flow.payLater && { payLaterAt: DateTime.now(), payLaterById: actor?.id ?? null }),
          subtotal,
          total,
          couponId: pricing.coupon?.id ?? null,
          couponCode: pricing.coupon?.code ?? null,
          couponDiscount: pricing.couponDiscount,
          manualDiscount: pricing.manualDiscount,
          manualDiscountReason: pricing.manualDiscount > 0 ? input.discount?.reason || null : null,
          manualDiscountById: pricing.manualDiscount > 0 ? (actor?.id ?? null) : null,
          surcharge: pricing.surcharge,
          surchargeReason: pricing.surcharge > 0 ? input.surcharge?.reason || null : null,
          surchargeById: pricing.surcharge > 0 ? (actor?.id ?? null) : null,
          notes: input.notes || null,
          createdById: actor?.id ?? null,
          idempotencyKey: key,
          movedAt: DateTime.now(),
          ...(partner && {
            partnerId: partner.id,
            commissionAmount: commissionFor(
              { type: partner.commissionType, value: partner.commissionValue },
              { subtotal, units: priced.reduce((sum, line) => sum + line.quantity, 0) }
            ),
          }),
        },
        { client: trx }
      )
      if (input.counterMethod && !free) {
        await OrderReceipt.create(
          {
            orderId: created.id,
            amount: total,
            paymentMethod: input.paymentMethod,
            counterMethod: input.counterMethod,
            receivedById: actor?.id ?? null,
            receivedAt: DateTime.now(),
          },
          { client: trx }
        )
      }

      await this.createLines(created.id, priced, trx)

      await this.history(created, null, OrderStatus.PENDING_PAYMENT, trx, actor)

      if (flow.entersKitchen) await this.enterKitchen(created, trx, actor)
      return { order: created, replayed: false }
    })

    // A retry of an order that already exists: no new events or notifications.
    if (!result.replayed) {
      await this.events.afterChange(result.order, {
        type: 'order.created',
        notifyStaff: result.order.status !== OrderStatus.PENDING_PAYMENT,
      })
    }
    return await this.orders.findInStore(storeId, result.order.id)
  }

  /**
   * Records money received and marks the order paid once it covers the
   * total. Usually one go; items added to a paid order (`addItems`) leave
   * the rest to receive, which a later receipt covers.
   *
   * Idempotent: Mercado Pago notifies the same approval more than once, often
   * at the same time (topics `order` and `payment`, plus the tracking page's
   * sync). The row lock makes the second call wait and find it recorded, so
   * the stock is consumed and the staff notified once. An approval that
   * finds nothing left to pay isn't recorded: `PaymentService.settle` gives
   * it back as a duplicate.
   */
  async markPaid(
    order: Order,
    meta: {
      /** The approved gateway attempt (online or the card machine): its amount was received. */
      payment?: Payment
      /** Legacy Checkout Pro orders only know the gateway's id. */
      mercadoPagoPaymentId?: string
      /** Received at the counter: how, recorded with who received it. */
      counterMethod?: CounterPaymentMethod
      /** At the counter: the amount the cashier saw and took (checked against what is due). */
      expected?: number
      /**
       * Already paid the same way is refused too, instead of read as a retry
       * (Pipo: another person may have just received it on the board).
       */
      refuseRepeat?: boolean
    } = {},
    actor?: User
  ) {
    if (meta.counterMethod) await this.assertReceivable(order, meta.counterMethod)
    if (order.paymentStatus === PaymentStatus.PAID) {
      if (meta.refuseRepeat) throw alreadyPaid()
      return order
    }
    if (meta.counterMethod) assertNotPartnerOrder(order)
    let wasAwaitingPayment = false

    const changed = await db.transaction(async (trx) => {
      await this.lock(order, trx)
      // Paid or cancelled while the cashier had it open: say so, never "received".
      if (meta.counterMethod) await this.assertReceivable(order, meta.counterMethod, trx)
      if (order.paymentStatus === PaymentStatus.PAID) {
        if (meta.refuseRepeat) throw alreadyPaid()
        return false
      }
      if (meta.counterMethod) assertExpected(order.amountDue, meta.expected)
      wasAwaitingPayment = order.status === OrderStatus.PENDING_PAYMENT
      return await this.receive(order, meta, trx, actor)
    })

    if (changed) await this.events.afterChange(order, { notifyStaff: wasAwaitingPayment })
    return order
  }

  /**
   * Records a receipt (under the caller's lock) and marks the order paid
   * once it covers the total. False when there was nothing to record: the
   * approval was recorded before, or nothing was left to pay. Also used by
   * `PayLaterService`, inside its transaction.
   */
  async receive(
    order: Order,
    meta: {
      payment?: Payment
      /** The order's part of a charge for several orders (ADR 0031). */
      share?: number
      mercadoPagoPaymentId?: string
      counterMethod?: CounterPaymentMethod
    },
    trx: TransactionClientContract,
    actor?: User
  ) {
    if (
      meta.payment &&
      (await OrderReceipt.query({ client: trx })
        .where({ paymentId: meta.payment.id, orderId: order.id })
        .first())
    ) {
      return false
    }
    const due = order.amountDue
    // Nothing left to pay (paid another way, or refunded): an approval isn't
    // recorded and goes back as a duplicate; the order stays as it is.
    if (due <= 0) return false
    // An approval for more than is due (an older Pix paid after items were
    // added to an order already paid) isn't the order's: it goes back whole,
    // and what is due is received at the counter.
    const approved = meta.payment ? (meta.share ?? meta.payment.amount) : null
    if (approved !== null && approved > due + 0.005) return false
    const first = order.amountPaid <= 0
    const method = meta.counterMethod
      ? PaymentMethod.COUNTER
      : (meta.payment?.method ?? order.paymentMethod)
    const amount = approved ?? due
    await OrderReceipt.create(
      {
        orderId: order.id,
        amount,
        fee: meta.payment?.fee ?? 0,
        paymentMethod: method,
        counterMethod: meta.counterMethod ?? null,
        paymentId: meta.payment?.id ?? null,
        receivedById: meta.counterMethod ? (actor?.id ?? null) : null,
        receivedAt: DateTime.now(),
      },
      { client: trx }
    )
    order.amountPaid = money(order.amountPaid + amount)
    // The order's own fields describe how it was first paid (the card,
    // reports before receipts); later receipts only add up.
    if (first) {
      order.paymentMethod = method
      if (meta.counterMethod) {
        order.counterMethod = meta.counterMethod
        order.paidById = actor?.id ?? null
      }
    }
    // A charge for several orders isn't this order's to refund: only its receipt knows it.
    const gatewayId =
      meta.mercadoPagoPaymentId ??
      (meta.payment?.gateway === 'mercado_pago' && meta.share === undefined
        ? meta.payment.gatewayPaymentId
        : null)
    if (gatewayId && !order.mercadoPagoPaymentId) order.mercadoPagoPaymentId = gatewayId
    if (order.amountDue <= 0) {
      order.paymentStatus = PaymentStatus.PAID
      // When it was first paid (later receipts have their own time).
      order.paidAt ??= DateTime.now()
      if (order.status === OrderStatus.PENDING_PAYMENT) {
        await this.enterKitchen(order, trx, actor)
      }
    }
    await order.useTransaction(trx).save()
    return true
  }

  /**
   * Adds lines to an order still waiting in the queue (the customer asked
   * for a drink more). Only adding: anything else is cancelling and placing
   * it again. Priced, checked against the stock and consumed like a new
   * order; the lines keep the order's place in the kitchen. The amount is
   * received right away (`counterMethod`) or left to receive (the card
   * machine, or at pickup): a paid order goes back to having something to
   * receive.
   */
  async addItems(
    storeId: string,
    orderId: string,
    input: {
      lines: OrderLineInput[]
      counterMethod?: CounterPaymentMethod
      /** What the cashier showed and took with `counterMethod` (all that is due after adding). */
      amount?: number
      idempotencyKey?: string
    },
    actor: User
  ) {
    const order = await this.orders.findInStore(storeId, orderId)
    assertNotPartnerOrder(order)
    const key = input.idempotencyKey || null
    const added = await db.transaction(async (trx) => {
      await this.lock(order, trx)
      // A retry of an addition that went through (its answer was lost).
      if (
        key &&
        (await OrderItem.query({ client: trx })
          .where({ orderId: order.id, additionKey: key })
          .first())
      ) {
        return false
      }
      assertInQueue(order)
      // A charge waiting on the card machine was sent for the old total.
      await Payment.assertNoChargeWaiting(
        order.id,
        trx,
        'Há uma cobrança na maquininha para este pedido. Termine ou cancele essa cobrança antes de adicionar.'
      )

      const store = await Store.findOrFail(storeId, { client: trx })
      // Today's promotions on the new lines; the order's coupon and manual
      // discount stay the amounts they were.
      const promotions = await this.promotions.runningInStore(storeId, DateTime.now(), trx)
      const priced = await this.priceLines(store, input.lines, trx, promotions)
      const stock = stockLines(priced)
      await this.inventory.assertStock(store, stock, trx)
      await this.createLines(order.id, priced, trx, {
        addedAt: DateTime.now(),
        addedById: actor.id,
        additionKey: key,
      })
      await this.inventory.consumeForLines(order, store, stock, trx)

      const amount = linesTotal(priced)
      order.subtotal = money(order.subtotal + amount)
      order.total = money(order.total + amount)
      if (order.amountDue > 0 && order.paymentStatus === PaymentStatus.PAID) {
        order.paymentStatus = PaymentStatus.PENDING
      }
      await order.useTransaction(trx).save()
      if (input.counterMethod) {
        assertExpected(order.amountDue, input.amount)
        await this.receive(order, { counterMethod: input.counterMethod }, trx, actor)
      }
      return true
    })

    if (added) await this.events.afterChange(order)
    return await this.orders.findInStore(storeId, orderId)
  }

  /** Priced lines become rows: names and prices are snapshots, like the whole order. */
  private async createLines(
    orderId: string,
    priced: (PricedLine<Item> & { discount?: number; discountReason?: string | null })[],
    trx: TransactionClientContract,
    extra: { addedAt?: DateTime; addedById?: string; additionKey?: string | null } = {}
  ) {
    for (const line of priced) {
      const orderItem = await OrderItem.create(
        {
          orderId,
          itemId: line.item.id,
          name: line.item.name,
          displayName: line.displayName,
          unitPrice: line.unitPrice,
          listUnitPrice: line.listUnitPrice,
          promotionId: line.promotion?.id ?? null,
          promotionName: line.promotion?.name ?? null,
          promotionDiscount: line.promotionDiscount,
          quantity: line.quantity,
          preparedQuantity: 0,
          requiresPreparation: line.item.category.requiresPreparation,
          notes: line.notes,
          total: line.total,
          discount: line.discount ?? 0,
          discountReason: line.discountReason ?? null,
          addedAt: extra.addedAt ?? null,
          addedById: extra.addedById ?? null,
          additionKey: extra.additionKey ?? null,
        },
        { client: trx }
      )
      await OrderItemAddon.createMany(
        line.addons.map((addon) => ({
          orderItemId: orderItem.id,
          addonId: addon.id,
          name: addon.name,
          groupName: addon.groupName,
          inName: addon.inName,
          unitPrice: addon.price,
        })),
        { client: trx }
      )
    }
  }

  /**
   * "Receber pagamento" at the counter: refused for a cancelled order, and
   * for one already paid another way (the machine approved it, someone else
   * received it), so the customer isn't charged twice without anyone noticing.
   * The same method again is a retry: a success that changes nothing.
   */
  async assertReceivable(
    order: Order,
    method: CounterPaymentMethod,
    trx?: TransactionClientContract
  ) {
    if (order.status === OrderStatus.CANCELLED) {
      throw new AppException('Este pedido foi cancelado.', 409, 'E_ORDER_CANCELLED')
    }
    if (order.paymentStatus !== PaymentStatus.PAID) {
      // A charge for several orders is all or nothing (ADR 0031): receiving
      // one of them now would send the whole charge back.
      if (await Payment.waitingInBatch(order.id, trx)) {
        throw inBatchCharge(order)
      }
      return
    }
    const last = await OrderReceipt.query({ client: trx })
      .where('orderId', order.id)
      .orderBy('id', 'desc')
      .first()
    if (last?.counterMethod !== method) {
      throw alreadyPaid()
    }
  }

  /** A new payment attempt started (e.g. a new Pix after a rejected card). */
  async markPaymentPending(order: Order) {
    // Paid in part (items added after paying): a stale online attempt doesn't change it.
    if (order.amountPaid > 0) return order
    if (order.paymentStatus === PaymentStatus.PENDING) return order
    if (order.paymentStatus === PaymentStatus.PAID) return order
    const changed = await db.transaction(async (trx) => {
      await this.lock(order, trx)
      // An approval that landed meanwhile wins.
      if (order.paymentStatus === PaymentStatus.PENDING) return false
      if (order.paymentStatus === PaymentStatus.PAID) return false
      order.paymentStatus = PaymentStatus.PENDING
      await order.save()
      return true
    })
    if (changed) await this.events.afterChange(order)
    return order
  }

  async markPaymentFailed(order: Order) {
    if (order.amountPaid > 0) return order
    if (order.paymentStatus !== PaymentStatus.PENDING) return order
    const changed = await db.transaction(async (trx) => {
      await this.lock(order, trx)
      if (order.paymentStatus !== PaymentStatus.PENDING) return false
      order.paymentStatus = PaymentStatus.FAILED
      await order.save()
      return true
    })
    if (changed) await this.events.afterChange(order)
    return order
  }

  /**
   * Kitchen progress. `quantity` may be negative to undo a mistaken tap.
   * Order status follows the lines: some done → preparing, all done → ready.
   */
  async prepareUnits(storeId: string, units: { lineId: number; quantity: number }[], actor?: User) {
    const changed = await db.transaction(async (trx) => {
      // The orders first, like addItems: items being added to one of them
      // are committed (and counted) before its status is worked out here.
      const owners = await OrderItem.query({ client: trx })
        .whereIn(
          'id',
          units.map((unit) => unit.lineId)
        )
        .select('orderId')
      await trx
        .from('orders')
        .whereIn('id', [...new Set(owners.map((owner) => owner.orderId))].sort())
        .forUpdate()
        .select('id')
      const lines = await OrderItem.query({ client: trx })
        .whereIn(
          'id',
          units.map((unit) => unit.lineId)
        )
        .preload('order')
        .forUpdate()

      const orders = new Map<string, Order>()
      const progressed = new Set<string>()
      let made = 0
      for (const unit of units) {
        const line = lines.find((candidate) => candidate.id === unit.lineId)
        if (!line || line.order.storeId !== storeId) {
          throw new AppException('Item do pedido não encontrado', 404)
        }
        if (!ACTIVE_STATUSES.includes(line.order.status as (typeof ACTIVE_STATUSES)[number])) {
          throw new AppException(`O pedido #${line.order.number} não está em produção`, 409)
        }
        const before = line.preparedQuantity
        line.preparedQuantity = Math.min(
          line.quantity,
          Math.max(0, line.preparedQuantity + unit.quantity)
        )
        await line.useTransaction(trx).save()
        const gained = Math.max(0, line.preparedQuantity - before)
        made += gained
        if (gained > 0) progressed.add(line.order.id)
        orders.set(line.order.id, line.order)
      }

      for (const order of orders.values()) {
        // A pastry of it made, even without a new status: not stalled (an undo isn't progress).
        if (progressed.has(order.id)) {
          order.movedAt = DateTime.now()
          await order.useTransaction(trx).save()
        }
        await this.syncKitchenStatus(order, trx, actor)
      }
      // The kitchen's pace is learned from these (ADR 0026); an undo isn't pace.
      if (made > 0) await this.kitchen.logTapInStore(trx, storeId, made)
      return [...orders.values()]
    })

    for (const order of changed) await this.events.afterChange(order)
  }

  /**
   * Handed over at the counter. Only once paid: a counter payment is
   * recorded with how it was paid ("Receber pagamento"), never assumed here.
   */
  async complete(storeId: string, orderId: string, actor?: User) {
    const order = await this.orders.findInStore(storeId, orderId)
    // Idempotent: a retried "Entregar" after a lost response is a success.
    if (order.status === OrderStatus.COMPLETED) return order
    const changed = await db.transaction(async (trx) => {
      await this.lock(order, trx)
      if (order.status === OrderStatus.COMPLETED) return false
      // Being cancelled: a manager decides before it leaves the store.
      if (await this.pendingCancelRequest(order, trx)) {
        throw new AppException(
          'Há um pedido de cancelamento aguardando um gerente. Resolva antes de entregar.',
          409,
          'E_CANCEL_REQUESTED'
        )
      }
      // "Pagar depois" goes unpaid: the managers follow it until it is received.
      if (order.paymentStatus !== PaymentStatus.PAID && !order.payLaterAt) {
        throw new AppException(
          'Receba o pagamento antes de entregar o pedido.',
          409,
          'E_PAYMENT_REQUIRED'
        )
      }
      await this.transition(order, OrderStatus.COMPLETED, trx, actor)
      await order.save()
      return true
    })
    if (changed) await this.events.afterChange(order)
    return order
  }

  /**
   * `onlyUnpaid`: the counter dropping an order that never reached the
   * kitchen nor took any money (a POS order whose card was refused). Checked
   * under the lock, so an approval landing meanwhile wins: 403, nothing to refund.
   */
  async cancel(
    storeId: string,
    orderId: string,
    actor?: User,
    {
      onlyUnpaid = false,
      guard,
      decisionNote = null,
      requesterTold = false,
    }: {
      onlyUnpaid?: boolean
      /** More checks on the locked order (a partner's cancellation window, ADR 0024). */
      guard?: (order: Order, trx: TransactionClientContract) => Promise<void>
      /** A manager approving a cancellation request: their note on it. */
      decisionNote?: string | null
      /** The caller tells who asked to cancel (`CancelRequestService`); otherwise this does. */
      requesterTold?: boolean
    } = {}
  ) {
    let answered: OrderCancelRequest[] = []
    const order = await this.orders.findInStore(storeId, orderId)
    // Idempotent: cancelling twice (a double tap, the expiry job meanwhile)
    // must not reverse the stock twice.
    if (order.status === OrderStatus.CANCELLED) return order
    const changed = await db.transaction(async (trx) => {
      await this.lock(order, trx)
      if (order.status === OrderStatus.CANCELLED) return false
      if (guard) await guard(order, trx)
      if (onlyUnpaid) {
        assertDiscardable(order)
        // The customer may still pay it on the machine: that charge ends first.
        await Payment.assertNoChargeWaiting(
          order.id,
          trx,
          'A cobrança deste pedido ainda está na maquininha. Cancele a cobrança antes de descartar.'
        )
      }
      await this.transition(order, OrderStatus.CANCELLED, trx, actor)
      await this.inventory.reverseForOrder(order, trx)
      await order.save()
      // A cancellation someone asked for is answered by this one.
      answered = await OrderCancelRequest.query({ client: trx }).where({
        orderId: order.id,
        status: CancelRequestStatus.PENDING,
      })
      await OrderCancelRequest.approvePending(
        { orderId: order.id },
        { decidedById: actor?.id ?? null, note: decisionNote },
        trx
      )
      return true
    })
    if (changed) {
      await this.events.afterChange(order)
      if (!requesterTold) await this.events.tellRequesters(order, answered, actor)
    }
    return order
  }

  /**
   * The partner handed the order to their customer (ADR 0024), after the
   * store handed it to them. Repeating it is a success.
   */
  async deliverToCustomer(storeId: string, partnerId: string, orderId: string, actor: User) {
    const order = await this.orders.findForPartnerInStore(storeId, partnerId, orderId)
    if (order.partnerDeliveredAt) return order
    const changed = await db.transaction(async (trx) => {
      await this.lock(order, trx)
      if (order.partnerDeliveredAt) return false
      if (order.status !== OrderStatus.COMPLETED) {
        throw new AppException(
          order.status === OrderStatus.CANCELLED
            ? 'Este pedido foi cancelado.'
            : 'A loja ainda não entregou este pedido para você.',
          409,
          'E_NOT_HANDED_OVER'
        )
      }
      order.partnerDeliveredAt = DateTime.now()
      order.partnerDeliveredById = actor.id
      await order.useTransaction(trx).save()
      return true
    })
    if (changed) this.events.partnerOrdersChanged(order)
    return order
  }

  private async pendingCancelRequest(order: Order, trx: TransactionClientContract) {
    return await OrderCancelRequest.query({ client: trx })
      .where({ orderId: order.id, status: CancelRequestStatus.PENDING })
      .first()
  }

  /** Channel `partner`: the partner, locked, open for orders; null for other channels. */
  private async lockPartner(store: Store, input: CreateOrderInput, trx: TransactionClientContract) {
    if (input.channel !== OrderChannel.PARTNER) return null
    if (!input.partnerId) throw new AppException('Parceiro obrigatório.', 422)
    const partner = await this.partners.findInStore(store.id, input.partnerId, trx, { lock: true })
    if (partner.pausedAt) {
      throw new AppException(
        'As vendas deste parceiro estão pausadas pela loja.',
        409,
        'E_PARTNER_PAUSED'
      )
    }
    // The store's kitchen makes it: only while the store is open.
    if (!store.isOpen) {
      throw new AppException('A loja está fechada agora.', 409, 'E_STORE_CLOSED')
    }
    return partner
  }

  private assertCanOrder(store: Store, input: CreateOrderInput) {
    if (input.lines.length === 0) {
      throw new AppException('Adicione pelo menos um item ao pedido.', 422)
    }
    if (input.channel === OrderChannel.ONLINE && !store.isOpen) {
      const opensAt = store.availabilityAt().opensAt
      throw new AppException(
        opensAt
          ? `A loja está fechada agora. Abre ${opensAt.setLocale('pt-BR').toFormat("cccc 'às' HH:mm")}.`
          : 'A loja não está aceitando pedidos agora.',
        409,
        'E_STORE_CLOSED'
      )
    }
    if (
      input.paymentMethod === PaymentMethod.COUNTER &&
      input.channel === OrderChannel.ONLINE &&
      !store.counterPaymentEnabled
    ) {
      throw new AppException('Esta loja só aceita pagamento online.', 422)
    }
  }

  /**
   * A new order's money (ADR 0029): the lines with today's promotions (none
   * for a partner's sale: the commission is on the subtotal) and their
   * discounts by hand, the coupon off the subtotal, then the order's
   * discount by hand off what is left (the lines' and the order's within
   * the attendants' limit), then the surcharge. The same for the order and
   * its quote.
   */
  private async priceOrder(
    store: Store,
    input: QuoteInput & { phone: string | null; checkCustomer?: boolean },
    trx: TransactionClientContract
  ) {
    const now = DateTime.now()
    const partner = input.channel === OrderChannel.PARTNER
    const lineDiscounts = input.lines.map((line) => line.discount ?? null)
    if (
      partner &&
      (input.couponCode || input.discount || input.surcharge || lineDiscounts.some(Boolean))
    ) {
      throw new AppException('Vendas de parceiro não têm desconto.', 422, 'E_PARTNER_ORDER')
    }
    const promotions = partner ? [] : await this.promotions.runningInStore(store.id, now, trx)
    const listed = await this.priceLines(store, input.lines, trx, promotions)
    const priced = withLineDiscounts(listed, lineDiscounts)
    const subtotal = linesTotal(priced)
    const lineDiscount = money(priced.reduce((sum, line) => sum + line.discount, 0))
    const redeemed = input.couponCode
      ? await this.coupons.redeem(
          store.id,
          input.couponCode,
          {
            subtotal,
            lines: priced,
            phone: input.phone,
            now,
            checkCustomer: input.checkCustomer,
          },
          trx
        )
      : null
    const manual = input.discount
      ? manualDiscountAmount(input.discount, money(subtotal - (redeemed?.discount ?? 0)))
      : 0
    if (input.discount || lineDiscount > 0) {
      assertManualDiscountAllowed({
        amount: money(manual + lineDiscount),
        subtotal: money(subtotal + lineDiscount),
        manager: input.manager ?? false,
        limitPercent: store.attendantDiscountLimit,
      })
    }
    const surcharge = input.surcharge ? surchargeAmount(input.surcharge, subtotal) : 0
    const totals = orderTotals(subtotal, redeemed?.discount ?? 0, manual, surcharge)
    return {
      priced,
      coupon: redeemed?.coupon ?? null,
      promotionSavings: promotionSavings(priced),
      lineDiscount,
      ...totals,
    }
  }

  /**
   * An order's totals before it is placed (the bag's review, the POS
   * ticket): promotions, coupon and discount by hand worked out exactly as
   * `create` will, with the coupon's 422 when it doesn't apply. The public
   * quote passes `checkCustomer: false` (see `CouponService.redeem`).
   */
  async quote(store: Store, input: QuoteInput, options: { checkCustomer?: boolean } = {}) {
    return await db.transaction(async (trx) => {
      const phone = customerPhone(input.phone)
      const pricing = await this.priceOrder(store, { ...input, phone, ...options }, trx)
      return quoteOf(pricing)
    })
  }

  /**
   * An online cart's lines as the order will price them, with the totals
   * (the WhatsApp attendant's summary, ADR 0030): availability, choice
   * groups and promotions checked exactly as `create` does, the 422 of the
   * first line that can't be ordered. No coupon, no discount.
   */
  async review(store: Store, lines: OrderLineInput[]) {
    return await db.transaction(async (trx) => {
      const pricing = await this.priceOrder(
        store,
        { channel: OrderChannel.ONLINE, lines, phone: null },
        trx
      )
      return {
        ...quoteOf(pricing),
        lines: pricing.priced.map((line) => ({
          itemId: line.item.id,
          name: line.displayName ?? line.item.name,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          details: [
            ...line.addons.map((addon) =>
              addon.groupName ? `${addon.groupName}: ${addon.name}` : addon.name
            ),
            ...(line.notes ? [`obs.: ${line.notes}`] : []),
          ],
          total: line.total,
        })),
      }
    })
  }

  /**
   * A discount by hand on an order already sent, before anything is received
   * ("Dar desconto" on the board): replaces the one it had (null takes it
   * off), within the attendants' limit. An order left at zero is paid.
   */
  async setDiscount(
    storeId: string,
    orderId: string,
    input: ManualDiscountInput | null,
    actor: User,
    manager: boolean
  ) {
    return await this.adjust(storeId, orderId, { discount: input }, actor, manager)
  }

  /**
   * A surcharge on an order already sent, before anything is received
   * ("Adicionar valor" on the board): packaging, a service fee. Replaces the
   * one it had (null takes it off); any front-of-house member, no limit.
   */
  async setSurcharge(storeId: string, orderId: string, input: SurchargeInput | null, actor: User) {
    return await this.adjust(storeId, orderId, { surcharge: input }, actor, false)
  }

  /**
   * The discount and the surcharge of an order changed together (Pipo sends
   * both on one card). `seen`: the total before and after that the person
   * approved; anything else is refused (409 `E_AMOUNT_CHANGED`).
   */
  async adjust(
    storeId: string,
    orderId: string,
    input: OrderAdjustment,
    actor: User,
    manager: boolean,
    seen?: { before: number; after: number }
  ) {
    const order = await this.orders.findInStore(storeId, orderId)
    assertNotPartnerOrder(order)
    const changed = await db.transaction(async (trx) => {
      await this.lock(order, trx)
      const before = order.total
      if (!(await this.applyAdjustment(order, input, actor, manager, trx))) return false
      if (seen && (before !== seen.before || order.total !== seen.after)) {
        throw new AppException(
          `O valor do pedido mudou para ${brl(before)}. Confira e confirme de novo.`,
          409,
          'E_AMOUNT_CHANGED'
        )
      }
      await order.useTransaction(trx).save()
      if (order.total <= 0) await this.settleFree(order, trx, actor)
      return true
    })
    if (changed) await this.events.afterChange(order)
    return await this.orders.findInStore(storeId, orderId)
  }

  /**
   * What `adjust` would do to an order just read, with the same refusals and
   * nothing saved: its totals before and after (null: it is already so).
   */
  async previewAdjustment(order: Order, input: OrderAdjustment, actor: User, manager: boolean) {
    assertNotPartnerOrder(order)
    const totals = () => ({
      discount: order.manualDiscount,
      surcharge: order.surcharge,
      total: order.total,
    })
    const before = totals()
    if (!(await this.applyAdjustment(order, input, actor, manager))) return null
    return { before, after: totals() }
  }

  /** Changes the order in memory, checked; false when it is already so (a retry). */
  private async applyAdjustment(
    order: Order,
    input: OrderAdjustment,
    actor: User,
    manager: boolean,
    trx?: TransactionClientContract
  ) {
    const discounted = await this.applyDiscount(order, input.discount, actor, manager, trx)
    const surcharged = await this.applySurcharge(order, input.surcharge, actor, trx)
    order.total = orderTotals(
      order.subtotal,
      order.couponDiscount,
      order.manualDiscount,
      order.surcharge
    ).total
    return discounted || surcharged
  }

  private async applyDiscount(
    order: Order,
    input: ManualDiscountInput | null | undefined,
    actor: User,
    manager: boolean,
    trx?: TransactionClientContract
  ) {
    if (input === undefined) return false
    const base = money(order.subtotal - order.couponDiscount)
    const amount = input ? manualDiscountAmount(input, base) : 0
    const reason = amount > 0 ? input?.reason || null : null
    // The same discount again (a retry, even after it left the order at
    // zero and paid): nothing changes.
    if (amount === order.manualDiscount && reason === order.manualDiscountReason) return false
    assertDiscountable(order)
    await Payment.assertNoChargeWaiting(
      order.id,
      trx,
      'Há uma cobrança na maquininha para este pedido. Termine ou cancele essa cobrança antes de dar desconto.'
    )
    const store = await Store.findOrFail(order.storeId, { client: trx })
    if (input) {
      // The lines' discounts given at the POS count in the same limit.
      const lineDiscount = money(order.items.reduce((sum, line) => sum + line.discount, 0))
      assertManualDiscountAllowed({
        amount: money(amount + lineDiscount),
        subtotal: money(order.subtotal + lineDiscount),
        manager,
        limitPercent: store.attendantDiscountLimit,
      })
    }
    order.manualDiscount = amount
    order.manualDiscountReason = reason
    order.manualDiscountById = amount > 0 ? actor.id : null
    return true
  }

  private async applySurcharge(
    order: Order,
    input: SurchargeInput | null | undefined,
    actor: User,
    trx?: TransactionClientContract
  ) {
    if (input === undefined) return false
    const amount = input ? surchargeAmount(input, order.subtotal) : 0
    const reason = amount > 0 ? input?.reason || null : null
    // The same surcharge again (a retry): nothing changes.
    if (amount === order.surcharge && reason === order.surchargeReason) return false
    assertDiscountable(order, 'adicional')
    await Payment.assertNoChargeWaiting(
      order.id,
      trx,
      'Há uma cobrança na maquininha para este pedido. Termine ou cancele essa cobrança antes de mudar o valor.'
    )
    order.surcharge = amount
    order.surchargeReason = reason
    order.surchargeById = amount > 0 ? actor.id : null
    return true
  }

  /** Nothing left to pay: paid with no receipt, and to the kitchen if it was waiting. */
  private async settleFree(order: Order, trx: TransactionClientContract, actor?: User) {
    order.paymentStatus = PaymentStatus.PAID
    order.paidAt ??= DateTime.now()
    order.paidById ??= actor?.id ?? null
    await order.useTransaction(trx).save()
    if (order.status === OrderStatus.PENDING_PAYMENT) await this.enterKitchen(order, trx, actor)
  }

  /** Loads the lines' items as the menu shows them, and prices each one (`#orders/pricing`). */
  private async priceLines(
    store: Store,
    lines: OrderLineInput[],
    trx: TransactionClientContract,
    promotions: PromotionRule[]
  ) {
    const itemIds = [...new Set(lines.map((line) => line.itemId))]
    const items = await Item.query({ client: trx })
      .whereIn('id', itemIds)
      .whereHas('category', (category) => category.where('store_id', store.id))
      .preload('category')
      .preload('addons')
      // In the item's order, like the menu: the legacy fallback picks the first
      // group, and the add-ons are saved (and printed) in this order.
      .preload('optionGroups', (groups) =>
        groups
          .orderBy('item_option_groups.order', 'asc')
          .preload('options', (options) => options.orderBy('option_group_addons.order', 'asc'))
      )
    const unavailable = await this.inventory.unavailable(store, trx)
    // "Leve N, pague M" counts the units of these lines together (added items: among themselves).
    return withBundles(
      lines.map((line) =>
        priceLine(
          items.find((candidate) => candidate.id === line.itemId),
          line,
          unavailable,
          promotions
        )
      ),
      promotions
    )
  }

  /** Received: stock is consumed; orders with nothing to cook are ready at once. */
  private async enterKitchen(order: Order, trx: TransactionClientContract, actor?: User) {
    await this.transition(order, OrderStatus.RECEIVED, trx, actor)
    await this.inventory.consumeForOrder(order, trx)
    await order.useTransaction(trx).save()
    await this.syncKitchenStatus(order, trx, actor)
  }

  private async syncKitchenStatus(order: Order, trx: TransactionClientContract, actor?: User) {
    const lines = await OrderItem.query({ client: trx }).where({
      orderId: order.id,
      requiresPreparation: true,
    })
    const done = lines.every((line) => line.preparedQuantity >= line.quantity)
    const started = lines.some((line) => line.preparedQuantity > 0)
    const target = done ? OrderStatus.READY : started ? OrderStatus.PREPARING : OrderStatus.RECEIVED

    if (target !== order.status && canTransition(order.status, target)) {
      await this.transition(order, target, trx, actor)
      await order.useTransaction(trx).save()
    }
  }

  /**
   * Locks the order's row for this transaction and reloads it, so changes to
   * the same order from different places wait for each other and the checks
   * after this run on the latest state (preloaded relations are kept).
   */
  async lock(order: Order, trx: TransactionClientContract) {
    await trx.from('orders').where('id', order.id).forUpdate().select('id').first()
    await order.useTransaction(trx).refresh()
  }

  private async transition(
    order: Order,
    to: OrderStatus,
    trx: TransactionClientContract,
    actor?: User
  ) {
    const from = order.status
    if (from === to) return
    if (!canTransition(from, to)) {
      throw new AppException(`Não é possível mudar o pedido de ${from} para ${to}.`, 409)
    }
    order.status = to
    // Told to the partner after the commit (afterChange).
    if (order.partnerId && (to === OrderStatus.READY || to === OrderStatus.COMPLETED)) {
      order.$extras.partnerAlert = to
    }
    order.movedAt = DateTime.now()
    if (to === OrderStatus.READY) order.readyAt = DateTime.now()
    if (to === OrderStatus.COMPLETED) order.completedAt = DateTime.now()
    await this.history(order, from, to, trx, actor)
  }

  private async history(
    order: Order,
    from: OrderStatus | null,
    to: OrderStatus,
    trx: TransactionClientContract,
    actor?: User
  ) {
    await OrderStatusHistory.create(
      { orderId: order.id, fromStatus: from, toStatus: to, userId: actor?.id ?? null },
      { client: trx }
    )
  }
}

/** An order's money before it is placed (`OrderService.quote`): the OrderQuote contract. */
export function quoteOf(pricing: {
  subtotal: number
  promotionSavings: number
  lineDiscount: number
  coupon: Coupon | null
  couponDiscount: number
  manualDiscount: number
  surcharge: number
  total: number
}) {
  const { coupon } = pricing
  return {
    subtotal: pricing.subtotal,
    promotionSavings: pricing.promotionSavings,
    coupon: coupon
      ? {
          code: coupon.code,
          description: coupon.description,
          discountType: coupon.discountType,
          value: coupon.value,
          maxDiscount: coupon.maxDiscount,
          minSubtotal: coupon.minSubtotal,
          /** Only these when `scoped`; the POS works out the discount with them. */
          scoped: coupon.scoped,
          itemIds: coupon.items.map((item) => item.id),
          categoryIds: coupon.categories.map((category) => category.id),
        }
      : null,
    couponDiscount: pricing.couponDiscount,
    manualDiscount: pricing.manualDiscount,
    lineDiscount: pricing.lineDiscount,
    surcharge: pricing.surcharge,
    total: pricing.total,
  }
}
