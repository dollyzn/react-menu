import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import type CounterPaymentMethod from '#enums/counter_payment_method'
import OrderStatus from '#enums/order_status'
import PaymentAttemptStatus from '#enums/payment_attempt_status'
import PaymentStatus from '#enums/payment_status'
import { money } from '#helpers/money'
import Customer from '#models/customer'
import Order from '#models/order'
import OrderReceipt from '#models/order_receipt'
import Payment from '#models/payment'
import PaymentOrder from '#models/payment_order'
import type User from '#models/user'
import {
  assertCanPayLater,
  assertChargeableTogether,
  assertExpected,
  assertNotPartnerOrder,
  assertPayLaterPhone,
  customerPhone,
  debtorOf,
} from '#orders/guards'
import { NOT_NEEDED } from '#payments/point'
import OrderRepository from '#repositories/order_repository'
import OrderEventsService from '#services/order_events_service'
import OrderService from '#services/order_service'

/**
 * "Pagar depois" (fiado): orders handed over unpaid, followed by the
 * managers until received. A POS order is sent that way by
 * `OrderService.create` (`payLater`); this turns an order already sent
 * into one and receives several of a customer at once. Reads are in
 * `OrderRepository` (`…PayLater…`).
 */
@inject()
export default class PayLaterService {
  constructor(
    private orders: OrderService,
    private orderRepo: OrderRepository,
    private events: OrderEventsService
  ) {}

  /**
   * Turns an unpaid order into "Pagar depois" (sent as "receber depois", the
   * customer will settle another day). Name and phone are who to charge: the
   * order's, or corrected now (also on an order already "pagar depois").
   * Repeating it is a success.
   */
  async mark(
    storeId: string,
    orderId: string,
    input: { name?: string | null; phone?: string | null },
    actor?: User
  ) {
    const order = await this.orderRepo.findInStore(storeId, orderId)
    assertNotPartnerOrder(order)
    const given = customerPhone(input.phone)
    const changed = await db.transaction(async (trx) => {
      await this.orders.lock(order, trx)
      assertCanPayLater(order)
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
      if (!order.payLaterAt) {
        await Payment.assertNoChargeWaiting(
          order.id,
          trx,
          'Há uma cobrança na maquininha para este pedido. Termine ou cancele essa cobrança antes.'
        )
      }
      assertPayLaterPhone(phone)
      // Linked to the customer of that phone (named as the counter says), like a POS order.
      if (phone !== order.customerPhone || name !== order.customerName || !order.customerId) {
        const customer = await Customer.forOrder(storeId, phone, name, {
          rename: true,
          client: trx,
        })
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
  async receive(
    storeId: string,
    input: { orderIds: string[]; method: CounterPaymentMethod; amount: number },
    actor: User
  ) {
    const orders = await this.ordersIn(storeId, input.orderIds)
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
        await this.orders.lock(order, trx)
        await this.orders.assertReceivable(order, input.method, trx)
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
      // Everything already received this way: a repeat of a request that went through.
      if (open.length === 0) return []
      assertExpected(money(open.reduce((sum, order) => sum + order.amountDue, 0)), input.amount)
      const changed: Order[] = []
      for (const order of open) {
        const owed = order.amountDue
        if (await this.orders.receive(order, { counterMethod: input.method }, trx, actor)) {
          changed.push(order)
          amount = money(amount + owed)
        }
      }
      return changed
    })
    for (const order of received) await this.events.afterChange(order)
    return { orders: received.length, amount }
  }

  /** These orders of the store, in id order (the order they are locked in); 404 if one isn't there. */
  async ordersIn(storeId: string, orderIds: string[]) {
    const orders = await Order.query().where({ storeId }).whereIn('id', orderIds).orderBy('id')
    if (orders.length !== orderIds.length) {
      throw new AppException('Pedido não encontrado.', 404, 'E_ORDER_NOT_FOUND')
    }
    return orders
  }

  /**
   * Holds the orders for one card machine charge (ADR 0031): checked on the
   * locked rows, then `payment` and each one's part are saved, so from here
   * on no one else can receive or charge them. `amount` is the total on
   * screen. Sending it to the machine comes after the commit.
   */
  async hold(orders: Order[], payment: Payment, amount: number) {
    await db.transaction(async (trx) => {
      for (const order of orders) {
        await this.orders.lock(order, trx)
        assertChargeableTogether(order)
        const waiting = await Payment.waitingOnMachine(order.id, trx)
        if (waiting && waiting.id !== payment.id) {
          throw new AppException(
            `O pedido #${order.number} já está em outra cobrança na maquininha. Termine ou cancele essa cobrança antes.`,
            409,
            'E_CHARGE_WAITING'
          )
        }
      }
      if (new Set(orders.map(debtorOf)).size > 1) {
        throw new AppException(
          'Escolha pedidos de um cliente só para receber juntos.',
          422,
          'E_MIXED_CUSTOMERS'
        )
      }
      const due = money(orders.reduce((sum, order) => sum + order.amountDue, 0))
      assertExpected(due, amount)
      const isNew = !payment.$isPersisted
      payment.amount = due
      await payment.useTransaction(trx).save()
      if (isNew) {
        await PaymentOrder.createMany(
          orders.map((order) => ({
            paymentId: payment.id,
            orderId: order.id,
            amount: order.amountDue,
          })),
          { client: trx }
        )
      }
    })
  }

  /**
   * An approved charge for several orders: a receipt for each, or none. When
   * any of them no longer owes its part (received another way after the
   * charge ran out of time), nothing is recorded and the answer is false: a
   * machine charge only goes back whole. The approval is saved in the same
   * transaction (`detail`, or `not_needed` when refused), and once refused it
   * stays so: its refund is on the way. The same approval told twice is a
   * success.
   */
  async receiveCharge(payment: Payment, detail: string | null) {
    const shares = await PaymentOrder.query().where('paymentId', payment.id).orderBy('orderId')
    const orders = await Order.query()
      .whereIn(
        'id',
        shares.map((share) => share.orderId)
      )
      .orderBy('id')
    const partOf = new Map(shares.map((share) => [share.orderId, share.amount]))
    const result = await db.transaction(async (trx) => {
      for (const order of orders) await this.orders.lock(order, trx)
      await payment.useTransaction(trx).refresh()
      if (payment.status === PaymentAttemptStatus.REFUNDED) return 'refused'
      const recorded = await OrderReceipt.query({ client: trx })
        .where('paymentId', payment.id)
        .first()
      if (recorded) {
        // An older answer read late may have written over it.
        if (payment.status !== PaymentAttemptStatus.APPROVED) {
          await payment
            .merge({ status: PaymentAttemptStatus.APPROVED, statusDetail: detail })
            .save()
        }
        return 'repeated'
      }
      const owed =
        payment.statusDetail !== NOT_NEEDED &&
        orders.length > 0 &&
        orders.every(
          (order) =>
            order.status === OrderStatus.COMPLETED &&
            Math.abs(order.amountDue - partOf.get(order.id)!) < 0.005
        )
      payment.status = PaymentAttemptStatus.APPROVED
      payment.statusDetail = owed ? detail : NOT_NEEDED
      await payment.save()
      if (!owed) return 'refused'
      for (const order of orders) {
        await this.orders.receive(order, { payment, share: partOf.get(order.id)! }, trx)
      }
      return 'received'
    })
    if (result === 'received') {
      for (const order of orders) await this.events.afterChange(order)
    }
    return result !== 'refused'
  }
}
