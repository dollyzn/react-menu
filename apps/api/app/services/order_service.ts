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
import PaymentMethod, { isOnlinePayment } from '#enums/payment_method'
import PaymentStatus from '#enums/payment_status'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { money } from '#helpers/money'
import { normalizeBrazilianPhone } from '#helpers/phone'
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
import { assertExpected, assertInQueue, assertNotPartnerOrder, debtorOf } from '#orders/guards'
import { ACTIVE_STATUSES, canTransition } from '#orders/order_state'
import { linesTotal, priceLine, stockLines, type PricedLine } from '#orders/pricing'
import { commissionFor } from '#partners/commission'
import OrderRepository from '#repositories/order_repository'
import InventoryService from '#services/inventory_service'
import OrderEventsService from '#services/order_events_service'
import PartnerService, { sellsItem } from '#services/partner_service'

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
  /** Online: the customer asked for WhatsApp notices (ADR 0025). */
  whatsappOptIn?: boolean
}

@inject()
export default class OrderService {
  constructor(
    private orders: OrderRepository,
    private events: OrderEventsService,
    private inventory: InventoryService,
    private partners: PartnerService
  ) {}

  /**
   * Creates an order from what the customer chose. Prices, availability and
   * add-on validity always come from the current menu, never from the client.
   */
  async create(storeId: string, input: CreateOrderInput, actor?: User) {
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
      this.assertCanOrder(store, input)
      const partner = await this.lockPartner(store, input, trx)

      const priced = await this.priceLines(store, input.lines, trx)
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
      const subtotal = linesTotal(priced)

      const phone = input.customer.phone ? normalizeBrazilianPhone(input.customer.phone) : null
      if (input.customer.phone && !phone) {
        throw new AppException('Telefone inválido. Use DDD + número.', 422, 'E_INVALID_PHONE')
      }
      const payLater =
        input.channel === OrderChannel.POS &&
        Boolean(input.payLater) &&
        !input.counterMethod &&
        !input.payOnMachine
      if (payLater && !phone) {
        throw new AppException(
          'Informe o telefone de quem vai pagar depois.',
          422,
          'E_PHONE_REQUIRED'
        )
      }
      if (input.channel === OrderChannel.ONLINE && !phone) {
        throw new AppException(
          'Informe um telefone para acompanhar o pedido.',
          422,
          'E_INVALID_PHONE'
        )
      }
      // The counter (staff) may correct a customer's name; an online order
      // only names a new customer (anyone can type someone else's phone).
      // A partner's customers aren't the store's (ADR 0024).
      const customer =
        phone && !partner
          ? input.channel === OrderChannel.ONLINE
            ? await Customer.firstOrCreate(
                { storeId, phone },
                { name: input.customer.name },
                { client: trx }
              )
            : await Customer.updateOrCreate(
                { storeId, phone },
                { name: input.customer.name },
                { client: trx }
              )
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
          // Only online customers ask for notices, and only with a phone to send them to.
          whatsappOptIn:
            input.channel === OrderChannel.ONLINE && Boolean(input.whatsappOptIn && phone),
          status: OrderStatus.PENDING_PAYMENT,
          paymentMethod: input.paymentMethod,
          ...(input.counterMethod
            ? {
                paymentStatus: PaymentStatus.PAID,
                counterMethod: input.counterMethod,
                paidAt: DateTime.now(),
                paidById: actor?.id ?? null,
                amountPaid: subtotal,
              }
            : { paymentStatus: PaymentStatus.PENDING, amountPaid: 0 }),
          ...(payLater && { payLaterAt: DateTime.now(), payLaterById: actor?.id ?? null }),
          subtotal,
          total: subtotal,
          notes: input.notes || null,
          createdById: actor?.id ?? null,
          idempotencyKey: key,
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
      if (input.counterMethod) {
        await OrderReceipt.create(
          {
            orderId: created.id,
            amount: subtotal,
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

      // Online payments wait for approval, and so does a POS order charged
      // on the machine when the store says so; the rest go to the kitchen.
      const waitsForMachine =
        input.channel === OrderChannel.POS &&
        Boolean(input.payOnMachine) &&
        !input.counterMethod &&
        store.pointKitchenAfterPayment
      // A partner's order always waits for the partner's machine (ADR 0024).
      if (!isOnlinePayment(input.paymentMethod) && !waitsForMachine && !partner) {
        await this.enterKitchen(created, trx, actor)
      }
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
    } = {},
    actor?: User
  ) {
    if (meta.counterMethod) await this.assertReceivable(order, meta.counterMethod)
    if (order.paymentStatus === PaymentStatus.PAID) return order
    if (meta.counterMethod) assertNotPartnerOrder(order)
    let wasAwaitingPayment = false

    const changed = await db.transaction(async (trx) => {
      await this.lock(order, trx)
      // Paid or cancelled while the cashier had it open: say so, never "received".
      if (meta.counterMethod) await this.assertReceivable(order, meta.counterMethod, trx)
      if (order.paymentStatus === PaymentStatus.PAID) return false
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
   * approval was recorded before, or nothing was left to pay.
   */
  private async receive(
    order: Order,
    meta: {
      payment?: Payment
      mercadoPagoPaymentId?: string
      counterMethod?: CounterPaymentMethod
    },
    trx: TransactionClientContract,
    actor?: User
  ) {
    if (
      meta.payment &&
      (await OrderReceipt.query({ client: trx }).where('paymentId', meta.payment.id).first())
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
    if (meta.payment && meta.payment.amount > due + 0.005) return false
    const first = order.amountPaid <= 0
    const method = meta.counterMethod
      ? PaymentMethod.COUNTER
      : (meta.payment?.method ?? order.paymentMethod)
    const amount = meta.payment ? meta.payment.amount : due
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
    const gatewayId =
      meta.mercadoPagoPaymentId ??
      (meta.payment?.gateway === 'mercado_pago' ? meta.payment.gatewayPaymentId : null)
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
      const waiting = await Payment.waitingOnMachine(order.id, trx)
      if (waiting) {
        throw new AppException(
          'Há uma cobrança na maquininha para este pedido. Termine ou cancele essa cobrança antes de adicionar.',
          409,
          'E_CHARGE_WAITING'
        )
      }

      const store = await Store.findOrFail(storeId, { client: trx })
      const priced = await this.priceLines(store, input.lines, trx)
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
    priced: PricedLine<Item>[],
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
          unitPrice: line.item.price,
          quantity: line.quantity,
          preparedQuantity: 0,
          requiresPreparation: line.item.category.requiresPreparation,
          notes: line.notes,
          total: line.total,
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
  private async assertReceivable(
    order: Order,
    method: CounterPaymentMethod,
    trx?: TransactionClientContract
  ) {
    if (order.status === OrderStatus.CANCELLED) {
      throw new AppException('Este pedido foi cancelado.', 409, 'E_ORDER_CANCELLED')
    }
    if (order.paymentStatus !== PaymentStatus.PAID) return
    const last = await OrderReceipt.query({ client: trx })
      .where('orderId', order.id)
      .orderBy('id', 'desc')
      .first()
    if (last?.counterMethod !== method) {
      throw new AppException(
        'Este pedido já foi pago. Confira antes de receber de novo.',
        409,
        'E_ALREADY_PAID'
      )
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
      for (const unit of units) {
        const line = lines.find((candidate) => candidate.id === unit.lineId)
        if (!line || line.order.storeId !== storeId) {
          throw new AppException('Item do pedido não encontrado', 404)
        }
        if (!ACTIVE_STATUSES.includes(line.order.status as (typeof ACTIVE_STATUSES)[number])) {
          throw new AppException(`O pedido #${line.order.number} não está em produção`, 409)
        }
        line.preparedQuantity = Math.min(
          line.quantity,
          Math.max(0, line.preparedQuantity + unit.quantity)
        )
        await line.useTransaction(trx).save()
        orders.set(line.order.id, line.order)
      }

      for (const order of orders.values()) {
        await this.syncKitchenStatus(order, trx, actor)
      }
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
      // Online orders wait for the customer's Pix or card: the managers' call.
      if (
        onlyUnpaid &&
        (order.channel !== OrderChannel.POS ||
          order.status !== OrderStatus.PENDING_PAYMENT ||
          order.amountPaid > 0)
      ) {
        throw new AppException(
          order.amountPaid > 0
            ? 'Este pedido já foi pago. Só um gerente pode cancelá-lo.'
            : order.channel === OrderChannel.PARTNER
              ? 'Pedido de parceiro: quem descarta é o próprio parceiro, ou um gerente.'
              : order.channel !== OrderChannel.POS
                ? 'Pedido online aguardando o pagamento do cliente. Só um gerente pode cancelá-lo.'
                : 'Este pedido já foi para a cozinha. Só um gerente pode cancelá-lo.',
          403,
          'E_NOT_DISCARDABLE'
        )
      }
      // The customer may still pay it on the machine: that charge ends first.
      if (onlyUnpaid) {
        const waiting = await Payment.waitingOnMachine(order.id, trx)
        if (waiting) {
          throw new AppException(
            'A cobrança deste pedido ainda está na maquininha. Cancele a cobrança antes de descartar.',
            409,
            'E_CHARGE_WAITING'
          )
        }
      }
      await this.transition(order, OrderStatus.CANCELLED, trx, actor)
      await this.inventory.reverseForOrder(order, trx)
      await order.save()
      // A cancellation someone asked for is answered by this one.
      answered = await OrderCancelRequest.query({ client: trx }).where({
        orderId: order.id,
        status: CancelRequestStatus.PENDING,
      })
      await OrderCancelRequest.query({ client: trx })
        .where({ orderId: order.id, status: CancelRequestStatus.PENDING })
        .update({
          status: CancelRequestStatus.APPROVED,
          decided_by_id: actor?.id ?? null,
          decided_at: DateTime.now().toSQL(),
          decision_note: decisionNote,
        })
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

  /**
   * Turns an unpaid order into "Pagar depois" (sent as "receber depois", the
   * customer will settle another day). Name and phone are who to charge: the
   * order's, or corrected now (also on an order already "pagar depois").
   * Repeating it is a success.
   */
  async markPayLater(
    storeId: string,
    orderId: string,
    input: { name?: string | null; phone?: string | null },
    actor?: User
  ) {
    const order = await this.orders.findInStore(storeId, orderId)
    assertNotPartnerOrder(order)
    const given = input.phone ? normalizeBrazilianPhone(input.phone) : null
    if (input.phone && !given) {
      throw new AppException('Telefone inválido. Use DDD + número.', 422, 'E_INVALID_PHONE')
    }
    const changed = await db.transaction(async (trx) => {
      await this.lock(order, trx)
      if (order.status === OrderStatus.CANCELLED) {
        throw new AppException('Este pedido foi cancelado.', 409, 'E_ORDER_CANCELLED')
      }
      if (order.paymentStatus === PaymentStatus.PAID) {
        throw new AppException('Este pedido já está pago.', 409, 'E_ALREADY_PAID')
      }
      const name = input.name?.trim() || order.customerName
      const phone = given ?? order.customerPhone
      // Already "pagar depois": a repeat, or a correction of who to charge.
      if (
        order.payLaterAt &&
        name === order.customerName &&
        phone === order.customerPhone &&
        order.customerId
      ) {
        return false
      }
      // Waiting for its online payment or the card machine (held from the kitchen).
      if (!order.payLaterAt && order.status === OrderStatus.PENDING_PAYMENT) {
        throw new AppException(
          'Este pedido ainda espera o pagamento. Ele não pode ficar para pagar depois.',
          409,
          'E_ORDER_NOT_IN_QUEUE'
        )
      }
      if (!order.payLaterAt && (await Payment.waitingOnMachine(order.id, trx))) {
        throw new AppException(
          'Há uma cobrança na maquininha para este pedido. Termine ou cancele essa cobrança antes.',
          409,
          'E_CHARGE_WAITING'
        )
      }
      if (!phone) {
        throw new AppException(
          'Informe o telefone de quem vai pagar depois.',
          422,
          'E_PHONE_REQUIRED'
        )
      }
      // Linked to the customer of that phone (named as the counter says), like a POS order.
      if (phone !== order.customerPhone || name !== order.customerName || !order.customerId) {
        const customer = await Customer.updateOrCreate(
          { storeId, phone },
          { name },
          { client: trx }
        )
        order.customerName = name
        order.customerPhone = phone
        order.customerId = customer.id
      }
      if (!order.payLaterAt) {
        order.payLaterAt = DateTime.now()
        order.payLaterById = actor?.id ?? null
      }
      await order.useTransaction(trx).save()
      return true
    })
    if (changed) await this.events.afterChange(order)
    return order
  }

  /**
   * "Receber" for several open "pagar depois" orders of one customer at once:
   * each gets a receipt for what it owes, the same way, under one transaction
   * (locked in id order, so two cashiers never deadlock). `amount` is the
   * total on screen. Orders already paid this same way are skipped, so a
   * repeated request records nothing twice.
   */
  async receivePayLater(
    storeId: string,
    input: { orderIds: string[]; method: CounterPaymentMethod; amount: number },
    actor: User
  ) {
    const orders = await Order.query()
      .where({ storeId })
      .whereIn('id', input.orderIds)
      .orderBy('id')
    if (orders.length !== input.orderIds.length) {
      throw new AppException('Pedido não encontrado.', 404, 'E_ORDER_NOT_FOUND')
    }
    if (orders.some((order) => !order.payLaterAt)) {
      throw new AppException(
        'Só pedidos marcados como “Pagar depois” são recebidos juntos.',
        422,
        'E_NOT_PAY_LATER'
      )
    }
    if (new Set(orders.map(debtorOf)).size > 1) {
      throw new AppException(
        'Escolha pedidos de um cliente só para receber juntos.',
        422,
        'E_MIXED_CUSTOMERS'
      )
    }
    let amount = 0
    const received = await db.transaction(async (trx) => {
      for (const order of orders) {
        await this.lock(order, trx)
        await this.assertReceivable(order, input.method, trx)
      }
      // Again on the locked rows: the customer may have been corrected meanwhile.
      if (orders.some((order) => !order.payLaterAt) || new Set(orders.map(debtorOf)).size > 1) {
        throw new AppException(
          'Os pedidos mudaram de cliente. Confira e tente de novo.',
          409,
          'E_MIXED_CUSTOMERS'
        )
      }
      const open = orders.filter((order) => order.paymentStatus !== PaymentStatus.PAID)
      const due = money(open.reduce((sum, order) => sum + order.amountDue, 0))
      // Everything already received this way: a repeat of a request that went through.
      if (open.length === 0) return []
      assertExpected(due, input.amount)
      const changed: Order[] = []
      for (const order of open) {
        const owed = order.amountDue
        if (await this.receive(order, { counterMethod: input.method }, trx, actor)) {
          changed.push(order)
          amount = money(amount + owed)
        }
      }
      return changed
    })
    for (const order of received) await this.events.afterChange(order)
    return { orders: received.length, amount }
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

  /** Loads the lines' items as the menu shows them, and prices each one (`#orders/pricing`). */
  private async priceLines(store: Store, lines: OrderLineInput[], trx: TransactionClientContract) {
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
    return lines.map((line) =>
      priceLine(
        items.find((candidate) => candidate.id === line.itemId),
        line,
        unavailable
      )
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
  private async lock(order: Order, trx: TransactionClientContract) {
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
