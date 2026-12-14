import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import OrderChannel from '#enums/order_channel'
import PaymentMethod from '#enums/payment_method'
import { created, noStore, ok, updated } from '#helpers/api_response'
import OrderService from '#services/order_service'
import OrderRepository from '#repositories/order_repository'
import { BUSINESS_TIMEZONE, businessDayOf } from '#helpers/business_time'
import { searchText } from '#helpers/query_string_parser'
import { payLaterOrder, staffOrderDetail } from '#orders/staff_order'
import PayLaterService from '#services/pay_later_service'
import ExpireUnpaidOrder from '#jobs/expire_unpaid_order'
import PaymentService from '#services/payment_service'
import OrderCancellationService from '#services/order_cancellation_service'
import Store from '#models/store'
import type Order from '#models/order'
import OrderStatus from '#enums/order_status'
import StoreRole from '#enums/store_role'
import { storeExistValidator, uuidValidator } from '#validators/common'
import {
  addOrderItemsValidator,
  orderListValidator,
  payLaterListValidator,
  payLaterCustomersValidator,
  receivePayLaterValidator,
  payLaterValidator,
  posOrderValidator,
  posQuoteValidator,
  receivePaymentValidator,
} from '#validators/order'
import { orderDiscountValidator, orderSurchargeValidator } from '#validators/discount'

@inject()
export default class OrdersController {
  constructor(
    private orders: OrderService,
    private orderRepo: OrderRepository,
    private payments: PaymentService,
    private cancellation: OrderCancellationService,
    private payLater: PayLaterService
  ) {}

  /** Orders of a business day (today by default), optionally by status. */
  async index({ params, request, bouncer }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const qs = request.qs()
    const list = (value: unknown) => (value === undefined ? undefined : [value].flat())
    const filters = await orderListValidator.validate({
      ...qs,
      status: list(qs.status),
      channel: list(qs.channel),
      paymentMethod: list(qs.paymentMethod),
      sort: [qs.sort].flat()[0],
      customerName: searchText(qs.customerName),
    })

    // This endpoint serves two screens of the panel's "Pedidos" page:
    // - "Ao vivo" (no `page`): today's orders in the Na fila / Em preparo /
    //   Prontos columns. Every member needs it (attendants hand orders over).
    // - "Histórico" (`page`, filters, any period): sales and customer data,
    //   managers only. Asking "Ao vivo" for another day (`date`) is the same
    //   as looking at the history, so it is managers only too.
    const today = DateTime.now().setZone(BUSINESS_TIMEZONE).toISODate()
    const day = filters.date ? businessDayOf(filters.date) : undefined
    const otherDay = day !== undefined && day.toISODate() !== today
    if (filters.page || otherDay) {
      await bouncer.authorize('hasStoreRole', storeId, [StoreRole.MANAGER])
    }

    // History (paginated, any period) or the live board (one business day).
    if (filters.page) {
      // How many orders each filter option would show, when the table asks
      // (its first page; the next pages reuse them).
      const page = await this.orderRepo.listHistoryInStore(storeId, filters)
      const facets = filters.facets
        ? await this.orderRepo.historyFacetsInStore(storeId, filters)
        : undefined
      return ok(page.all(), { ...page.getMeta(), facets })
    }
    return ok(
      await this.orderRepo.listInStore(storeId, {
        statuses: filters.status,
        date: day,
      })
    )
  }

  async show({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const orderId = await uuidValidator.validate(params.orderId)

    const order = await this.orderRepo.findInStore(storeId, orderId)
    return ok(await this.detail(order))
  }

  /** Managers: retries the refund of a cancelled paid order right away. */
  async refund({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const orderId = await uuidValidator.validate(params.orderId)

    const order = await this.orderRepo.findInStore(storeId, orderId)
    await this.payments.refundNow(order, await Store.findOrFail(storeId))

    return updated(await this.detail(order), `Pedido #${order.number} reembolsado`)
  }

  /** Staff detail: status history with who did it, and the payment attempts. */
  private async detail(order: Order) {
    const [payments] = await Promise.all([
      this.payments.listFor(order),
      order.load('paidBy'),
      order.load('manualDiscountBy'),
      order.load('surchargeBy'),
      order.load('receipts', (receipts) => receipts.preload('receivedBy').orderBy('id')),
    ])
    const refundPending =
      order.status === OrderStatus.CANCELLED && (await this.payments.hasRefundable(order))
    return staffOrderDetail(order, payments, refundPending)
  }

  /**
   * Point of sale: paid at the counter or later, goes straight to the
   * kitchen; charged on the card machine, it may wait for the approval
   * (`Store.pointKitchenAfterPayment`).
   */
  async store({ params, request, auth, bouncer }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const input = await request.validateUsing(posOrderValidator)
    const manager = await bouncer.allows('hasStoreRole', storeId, [StoreRole.MANAGER])

    const order = await this.orders.create(
      storeId,
      {
        ...input,
        channel: OrderChannel.POS,
        paymentMethod: PaymentMethod.COUNTER,
        counterMethod: input.counterMethod,
        payOnMachine: input.payOnMachine,
        payLater: input.payLater,
        couponCode: input.couponCode,
        discount: input.discount ?? null,
        surcharge: input.surcharge ?? null,
        manager,
        expectedTotal: input.amount,
        idempotencyKey: request.header('idempotency-key'),
      },
      auth.getUserOrFail()
    )
    // Waiting for the card machine: dropped by itself if nobody charges it.
    if (order.status === OrderStatus.PENDING_PAYMENT) await ExpireUnpaidOrder.scheduleFor(order)

    return created(order, `Pedido #${order.number} criado`)
  }

  /**
   * The POS ticket's totals (ADR 0029): today's promotions, the coupon (its
   * 422 says why it doesn't apply) and the discount by hand within the
   * attendant's limit, exactly as the order will be priced.
   */
  async quote({ params, request, response, bouncer }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const input = await request.validateUsing(posQuoteValidator)
    const manager = await bouncer.allows('hasStoreRole', storeId, [StoreRole.MANAGER])

    const quote = await this.orders.quote(await Store.findOrFail(storeId), {
      channel: OrderChannel.POS,
      lines: input.lines,
      phone: input.phone,
      couponCode: input.couponCode,
      discount: input.discount ?? null,
      surcharge: input.surcharge ?? null,
      manager,
    })
    // A read sent as POST: never kept for a replay (it changes with the menu).
    noStore(response)
    return ok(quote)
  }

  /** "Dar desconto" on the board: before anything is received; null takes it off. */
  async discount({ params, request, auth, bouncer }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const orderId = await uuidValidator.validate(params.orderId)
    const { discount } = await request.validateUsing(orderDiscountValidator)
    const manager = await bouncer.allows('hasStoreRole', storeId, [StoreRole.MANAGER])

    const order = await this.orders.setDiscount(
      storeId,
      orderId,
      discount,
      auth.getUserOrFail(),
      manager
    )
    return updated(
      order,
      discount
        ? `Desconto aplicado ao pedido #${order.number}`
        : `Desconto retirado do pedido #${order.number}`
    )
  }

  /** "Adicionar valor" on the board: before anything is received; null takes it off. */
  async surcharge({ params, request, auth }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const orderId = await uuidValidator.validate(params.orderId)
    const { surcharge } = await request.validateUsing(orderSurchargeValidator)

    const order = await this.orders.setSurcharge(storeId, orderId, surcharge, auth.getUserOrFail())
    return updated(
      order,
      surcharge
        ? `Valor adicionado ao pedido #${order.number}`
        : `Adicional retirado do pedido #${order.number}`
    )
  }

  async complete({ params, auth }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const orderId = await uuidValidator.validate(params.orderId)

    const order = await this.orders.complete(storeId, orderId, auth.getUserOrFail())

    return updated(order, `Pedido #${order.number} entregue`)
  }

  /**
   * Managers cancel any order (a paid one is refunded). Attendants only drop
   * one that is still waiting for its payment with nothing received (a POS
   * order whose card was refused on the machine).
   */
  async cancel({ params, auth, bouncer }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const orderId = await uuidValidator.validate(params.orderId)
    const manager = await bouncer.allows('hasStoreRole', storeId, [StoreRole.MANAGER])

    const order = await this.cancellation.cancel(storeId, orderId, auth.getUserOrFail(), {
      onlyUnpaid: !manager,
    })

    return updated(order, `Pedido #${order.number} cancelado`)
  }

  /** "Pagar depois" on an order already sent (front of house, like the POS). */
  async markPayLater({ params, request, auth }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const orderId = await uuidValidator.validate(params.orderId)
    const input = await request.validateUsing(payLaterValidator)

    const order = await this.payLater.mark(storeId, orderId, input, auth.getUserOrFail())

    return updated(order, `Pedido #${order.number} fica para pagar depois`)
  }

  /**
   * The managers' "Pagar depois": open ones, any day, with who sent them
   * that way; search, sort and pages like the history.
   */
  async payLaterList({ params, request }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const qs = request.qs()
    const filters = await payLaterListValidator.validate({
      ...qs,
      sort: [qs.sort].flat()[0],
      customerName: searchText(qs.customerName),
    })
    const page = await this.orderRepo.listPayLaterInStore(storeId, filters)
    return ok(page.all().map(payLaterOrder), page.getMeta())
  }

  /**
   * Open "pagar depois" by customer, with their orders (managers). Like the
   * order list beside it, it takes its own validator: the rows are customers
   * grouped in SQL, so there is no paginator to hand `ok()`.
   */
  async payLaterCustomers({ params, request }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const qs = request.qs()
    const filters = await payLaterCustomersValidator.validate({
      ...qs,
      sort: [qs.sort].flat()[0],
      search: searchText(qs.search),
    })
    const { data, meta } = await this.orderRepo.listPayLaterCustomersInStore(storeId, filters)
    return ok(
      data.map((customer) => ({ ...customer, orders: customer.orders.map(payLaterOrder) })),
      meta
    )
  }

  /** Several open "pagar depois" orders of one customer received at once (managers). */
  async receivePayLater({ params, request, auth }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const input = await request.validateUsing(receivePayLaterValidator)
    const result = await this.payLater.receive(storeId, input, auth.getUserOrFail())
    return updated(
      result,
      result.orders === 1 ? 'Pagamento recebido' : `${result.orders} pedidos recebidos`
    )
  }

  /** The tab's count and who owes the most (managers). */
  async payLaterSummary({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    return ok(await this.orderRepo.payLaterSummaryInStore(storeId))
  }

  /** Items added to an order still in the queue, charged now or left to receive. */
  async addItems({ params, request, auth }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const orderId = await uuidValidator.validate(params.orderId)
    const input = await request.validateUsing(addOrderItemsValidator)

    const order = await this.orders.addItems(
      storeId,
      orderId,
      { ...input, idempotencyKey: request.header('idempotency-key') },
      auth.getUserOrFail()
    )

    return updated(order, `Itens adicionados ao pedido #${order.number}`)
  }

  /** "Receber pagamento" at the counter: how it was paid, recorded with who received it. */
  async markPaid({ params, request, auth }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const orderId = await uuidValidator.validate(params.orderId)
    const { method, amount } = await request.validateUsing(receivePaymentValidator)

    const order = await this.orderRepo.findInStore(storeId, orderId)
    await this.orders.markPaid(
      order,
      { counterMethod: method, expected: amount },
      auth.getUserOrFail()
    )

    return updated(order, 'Pagamento recebido')
  }
}
