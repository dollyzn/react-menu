import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import type CounterPaymentMethod from '#enums/counter_payment_method'
import PaymentStatus from '#enums/payment_status'
import { money } from '#helpers/money'
import Customer from '#models/customer'
import Order from '#models/order'
import Payment from '#models/payment'
import type User from '#models/user'
import {
  assertCanPayLater,
  assertExpected,
  assertNotPartnerOrder,
  assertPayLaterPhone,
  customerPhone,
  debtorOf,
} from '#orders/guards'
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
}
