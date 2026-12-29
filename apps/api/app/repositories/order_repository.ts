import type { Infer } from '@vinejs/vine/types'
import db from '@adonisjs/lucid/services/db'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import CancelRequestStatus from '#enums/cancel_request_status'
import OrderChannel from '#enums/order_channel'
import OrderStatus from '#enums/order_status'
import PaymentStatus from '#enums/payment_status'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { containingName } from '#helpers/like'
import { money } from '#helpers/money'
import { digitsOfPhone } from '#helpers/phone'
import Order from '#models/order'
import OrderItem from '#models/order_item'
import OrderStatusHistory from '#models/order_status_history'
import type Customer from '#models/customer'
import { debtorOf } from '#orders/guards'
import { ACTIVE_STATUSES } from '#orders/order_state'
import type { orderListValidator } from '#validators/order'
import { NOT_SALES } from '#reports/sales'

/** The order history's filters ("Histórico"): what the list endpoint validated. */
export type HistoryFilters = Infer<typeof orderListValidator>
type HistoryFacet = 'status' | 'channel' | 'paymentMethod'

export type PayLaterSort = 'createdAt:asc' | 'createdAt:desc' | 'amountDue:desc' | 'amountDue:asc'
export type PayLaterCustomerSort = 'due:desc' | 'since:asc' | 'name:asc'

/** Who owes a "pagar depois" order, in SQL (`debtorOf` in `#orders/guards`). */
const DEBTOR = `coalesce(customer_phone, 'name:' || customer_name)`

/** One row per debtor of open "pagar depois": their latest name, phone, what they owe, since when. */
const debtorColumns = () => [
  db.raw(`${DEBTOR} as debtor`),
  db.raw('(array_agg(customer_name order by created_at desc))[1] as name'),
  db.raw('max(customer_phone) as phone'),
  db.raw('sum(total - amount_paid) as due'),
  db.raw('min(created_at) as since'),
]

/**
 * The staff's order search: part of the customer's name, with or without
 * accents; "#12" or "12" the order number; 4+ digits part of the phone.
 */
function matchingSearch(search: string) {
  const digits = search.replace(/\D/g, '')
  return (match: ModelQueryBuilderContract<typeof Order>) => {
    match.whereRaw(...containingName('customer_name', search))
    if (/^#?\d{1,5}$/.test(search)) match.orWhere('number', Number(digits))
    if (digits.length >= 4) match.orWhere('customer_phone', 'like', `%${digits}%`)
  }
}

/**
 * Who a manager means when naming a customer to Pipo: part of the name or,
 * for a number, the end of the phone. Never an order's number ("521" isn't
 * whoever has order #521), nor digits in the middle of a phone.
 */
function matchingCustomer(customer: string) {
  const digits = digitsOfPhone(customer)
  return (match: ModelQueryBuilderContract<typeof Order>) => {
    if (digits) match.where('customer_phone', 'like', `%${digits}`)
    else match.whereRaw(...containingName('customer_name', customer))
  }
}

/** Orders one "Quero acompanhar meu pedido" follows at most (the latest). */
const FOLLOWED_AT_ONCE = 3

/**
 * Reading orders, always through the store (or the partner, or the public
 * token). Writes and their rules live in `OrderService`.
 */
export default class OrderRepository {
  async findInStore(storeId: string, orderId: string) {
    const order = await Order.query()
      .where({ id: orderId, storeId })
      .preload('items', (items) => items.preload('addons').orderBy('id'))
      .preload('history', (history) => history.preload('user').orderBy('id'))
      .preload('partner')
      .preload('cancelRequests', (requests) =>
        requests.where('status', CancelRequestStatus.PENDING).preload('requestedBy')
      )
      .first()
    if (!order) throw new AppException('Pedido não encontrado', 404)
    return order
  }

  /** The order of this number on a business day (numbers start again each day), or null. */
  async findByNumberInStore(storeId: string, number: number, businessDate: string) {
    return await Order.query()
      .where({ storeId, number })
      .where('business_date', businessDate)
      .preload('items', (items) => items.preload('addons').orderBy('id'))
      .preload('history', (history) => history.orderBy('id'))
      .preload('partner')
      .preload('cancelRequests', (requests) =>
        requests.where('status', CancelRequestStatus.PENDING)
      )
      .first()
  }

  /** The business day (YYYY-MM-DD) of each of the store's orders, by order id. */
  async businessDatesInStore(storeId: string, orderIds: string[]) {
    if (orderIds.length === 0) return new Map<string, string>()
    const rows = await Order.query()
      .where('storeId', storeId)
      .whereIn('id', orderIds)
      .select('id', 'businessDate')
    return new Map(rows.map((order) => [order.id, order.businessDate.toISODate()!]))
  }

  /**
   * "Quero acompanhar meu pedido" (ADR 0025): the orders in progress of
   * the phone it came from (any of its spellings) at the store, placed in
   * the last day, now followed from the message's time (a newer message
   * renews the window; an older one delivered again never shortens it) and
   * sent to the WhatsApp id that wrote (older numbers' ids lack the ninth
   * digit). Partners' sales aren't the customer's to follow. The orders
   * followed (the latest few: a number many counter orders carry doesn't
   * get dozens of messages), read again after the update.
   */
  async followInStore(
    storeId: string,
    phones: string[],
    from: { at: DateTime; waId: string },
    /** One the customer named: followed too, if it is theirs and still going. */
    named: string | null = null
  ) {
    const orders = await this.followableInStore(storeId, phones, from.at, named)
    return await this.markFollowedInStore(
      storeId,
      orders.map((order) => order.id),
      from
    )
  }

  /**
   * The phone's orders in progress a "Quero acompanhar" at `at` follows: the
   * latest few placed in the day before it, plus one the customer named.
   */
  async followableInStore(
    storeId: string,
    phones: string[],
    at: DateTime,
    named: string | null = null
  ) {
    const going = () =>
      Order.query()
        .where({ storeId })
        .whereIn('customerPhone', phones)
        .whereIn('status', [OrderStatus.PENDING_PAYMENT, ...ACTIVE_STATUSES])
        .whereNot('channel', OrderChannel.PARTNER)
        .select('id')
    const found = await going()
      .where('createdAt', '>', at.minus({ days: 1 }).toJSDate())
      .orderBy('createdAt', 'desc')
      .limit(FOLLOWED_AT_ONCE)
    const extra = named ? await going().where('id', named).first() : null
    const ids = [...new Set([...found.map((order) => order.id), ...(extra ? [extra.id] : [])])]
    if (ids.length === 0) return []
    return await Order.query().where({ storeId }).whereIn('id', ids).orderBy('createdAt')
  }

  /**
   * Follows the orders from the message at `from.at` on the id that wrote
   * (never back to an older message), and reads them again as saved.
   */
  async markFollowedInStore(storeId: string, ids: string[], from: { at: DateTime; waId: string }) {
    if (ids.length === 0) return []
    await Order.query()
      .where({ storeId })
      .whereIn('id', ids)
      .where((query) =>
        query.whereNull('whatsappFollowedAt').orWhere('whatsappFollowedAt', '<', from.at.toJSDate())
      )
      .update({ whatsappFollowedAt: from.at.toJSDate(), whatsappWaId: from.waId })
    return await Order.query().where({ storeId }).whereIn('id', ids).orderBy('createdAt')
  }

  /**
   * Whether and where the order is followed, as saved now (not as an order
   * loaded before a transaction had it): a message while the order moves is
   * never lost.
   */
  async followOfInStore(storeId: string, orderId: string) {
    const row = await Order.query()
      .where({ id: orderId, storeId })
      .select('whatsappFollowedAt', 'whatsappWaId')
      .first()
    return { at: row?.whatsappFollowedAt ?? null, waId: row?.whatsappWaId ?? null }
  }

  /**
   * Cancelled while it waited for payment (a Pix left unpaid, expired): it
   * never reached the kitchen, and "cancelado" would tell the customer of an
   * order they had given up on.
   */
  async cancelledUnpaidInStore(storeId: string, orderId: string) {
    const row = await OrderStatusHistory.query()
      .whereIn('orderId', Order.query().where({ id: orderId, storeId }).select('id'))
      .where({ toStatus: OrderStatus.CANCELLED, fromStatus: OrderStatus.PENDING_PAYMENT })
      .select('id')
      .first()
    return Boolean(row)
  }

  /** The order's lines, in the order they were placed. */
  async linesInStore(storeId: string, orderId: string) {
    return await OrderItem.query()
      .whereIn('orderId', Order.query().where({ id: orderId, storeId }).select('id'))
      .orderBy('id')
  }

  /** The order placed with this Idempotency-Key (only its payment method), or null. */
  async placedByKeyInStore(storeId: string, idempotencyKey: string) {
    const order = await Order.query()
      .where({ storeId, idempotencyKey })
      .select('paymentMethod')
      .first()
    return order ? { paymentMethod: order.paymentMethod } : null
  }

  async findByToken(publicToken: string) {
    const order = await Order.query()
      .where({ publicToken })
      .preload('items', (items) => items.preload('addons').orderBy('id'))
      .preload('history')
      .preload('store')
      .first()
    if (!order) throw new AppException('Pedido não encontrado', 404)
    return order
  }

  /**
   * Units of each menu item sold on a business day ("Mais pedido hoje"):
   * cancelled orders and unpaid online ones are not sales.
   */
  async unitsSoldInStore(storeId: string, businessDate: string) {
    const rows = await db
      .from('order_items as oi')
      .join('orders as o', 'o.id', 'oi.order_id')
      .where('o.store_id', storeId)
      .where('o.business_date', businessDate)
      .whereNotIn('o.status', NOT_SALES)
      .whereNotNull('oi.item_id')
      .groupBy('oi.item_id')
      .select('oi.item_id')
      .sum('oi.quantity as units')
    return rows.map((row) => ({ itemId: row.item_id as string, units: Number(row.units) }))
  }

  /** Orders of the given public tokens (a device's own history), newest first. */
  async findManyByToken(publicTokens: string[]) {
    if (publicTokens.length === 0) return []
    return await Order.query()
      .whereIn('publicToken', publicTokens)
      .preload('items', (items) => items.preload('addons').orderBy('id'))
      .preload('store')
      .orderBy('createdAt', 'desc')
  }

  /** The store's orders of these customers (a phone's history), newest first. */
  async findByCustomersInStore(
    storeId: string,
    customerIds: ModelQueryBuilderContract<typeof Customer>,
    limit: number
  ) {
    return await Order.query()
      .where('storeId', storeId)
      .whereIn('customerId', customerIds)
      .preload('items', (items) => items.preload('addons').orderBy('id'))
      .orderBy('createdAt', 'desc')
      .limit(limit)
  }

  /**
   * A customer's numbers at the store (the WhatsApp contact panel): orders,
   * what they spent, first and last order, and what they order most. Sales
   * only, like the reports: not cancelled, not waiting for payment.
   * `customerIds` gives a fresh subquery per call (`idsByPhoneInStore`).
   */
  async customerStatsInStore(
    storeId: string,
    customerIds: () => ModelQueryBuilderContract<typeof Customer>
  ) {
    const sales = (query: ModelQueryBuilderContract<typeof Order>) =>
      query
        .where('storeId', storeId)
        .whereIn('customerId', customerIds())
        .whereNotIn('status', [OrderStatus.CANCELLED, OrderStatus.PENDING_PAYMENT])
    const totals = await sales(Order.query())
      .count('* as orders')
      .sum('total as spent')
      .min('created_at as first')
      .max('created_at as last')
      .first()
    const favorites = await db
      .from('order_items')
      .whereIn('order_id', sales(Order.query()).select('id'))
      .select(db.raw('coalesce(display_name, name) as name'))
      .sum('quantity as quantity')
      .groupByRaw('coalesce(display_name, name)')
      .orderBy('quantity', 'desc')
      .limit(3)
    const extras = totals?.$extras ?? {}
    const at = (value: unknown) =>
      value ? DateTime.fromJSDate(new Date(value as string)).toISO() : null
    return {
      orders: Number(extras.orders ?? 0),
      spent: money(Number(extras.spent ?? 0)),
      firstOrderAt: at(extras.first),
      lastOrderAt: at(extras.last),
      favorites: favorites.map((row) => ({
        name: String(row.name),
        quantity: Number(row.quantity),
      })),
    }
  }

  /** One of a partner's orders (404 for anyone else's). */
  async findForPartnerInStore(storeId: string, partnerId: string, orderId: string) {
    const order = await Order.query()
      .where({ id: orderId, storeId, partnerId })
      .preload('items', (items) => items.preload('addons').orderBy('id'))
      .preload('cancelRequests', (requests) =>
        requests.orderBy('id', 'desc').preload('requestedBy').preload('decidedBy')
      )
      .first()
    if (!order) throw new AppException('Pedido não encontrado', 404)
    return order
  }

  /**
   * A partner's board (ADR 0024): what is still going on (any day), plus a
   * business day's orders (today by default).
   */
  async listForPartnerInStore(
    storeId: string,
    partnerId: string,
    filters: { date?: DateTime } = {}
  ) {
    const date = (filters.date ?? DateTime.now().setZone(BUSINESS_TIMEZONE)).toISODate()!
    const today = DateTime.now().setZone(BUSINESS_TIMEZONE).toISODate()!
    return await Order.query()
      .where({ storeId, partnerId })
      .where((scope) => {
        scope.where('business_date', date)
        if (date === today) {
          scope
            .orWhereIn('status', [...ACTIVE_STATUSES, OrderStatus.PENDING_PAYMENT])
            .orWhere((open) =>
              open.where('status', OrderStatus.COMPLETED).whereNull('partner_delivered_at')
            )
        }
      })
      .preload('items', (items) => items.preload('addons').orderBy('id'))
      .preload('cancelRequests', (requests) =>
        requests.orderBy('id', 'desc').preload('requestedBy').preload('decidedBy')
      )
      .orderBy('createdAt', 'desc')
  }

  /** The board: a business day's orders (today by default). */
  async listInStore(storeId: string, filters: { statuses?: OrderStatus[]; date?: DateTime } = {}) {
    const date = (filters.date ?? DateTime.now().setZone(BUSINESS_TIMEZONE)).toISODate()!
    return await Order.query()
      .where({ storeId })
      .where('business_date', date)
      .if(filters.statuses?.length, (query) => query.whereIn('status', filters.statuses!))
      .preload('items', (items) => items.preload('addons').orderBy('id'))
      .preload('partner')
      .preload('cancelRequests', (requests) =>
        requests.where('status', CancelRequestStatus.PENDING).preload('requestedBy')
      )
      .orderBy('createdAt', 'asc')
  }

  /** Paginated order history with filters (staff "Histórico"). */
  async listHistoryInStore(storeId: string, filters: HistoryFilters) {
    const [column, direction] = (filters.sort ?? 'createdAt:desc').split(':') as [
      'createdAt' | 'total',
      'asc' | 'desc',
    ]
    return await this.historyQuery(storeId, filters)
      .preload('items', (items) => items.preload('addons').orderBy('id'))
      .orderBy(column === 'total' ? 'total' : 'created_at', direction)
      // Ties (same total) in a fixed order: pages never repeat or skip one.
      .orderBy('id')
      .paginate(filters.page ?? 1, filters.perPage ?? 20)
  }

  /**
   * How many orders each option of the history's filters would show: the
   * search, the period and the other filters apply, the filter's own choice
   * doesn't (so the rest of its options can still be picked).
   */
  async historyFacetsInStore(storeId: string, filters: HistoryFilters) {
    const count = async (facet: HistoryFacet, column: string) => {
      const rows = await this.historyQuery(storeId, filters, facet)
        .select(column)
        .count('* as total')
        .groupBy(column)
        .pojo<Record<string, string | number>>()
      return Object.fromEntries(rows.map((row) => [String(row[column]), Number(row.total)]))
    }
    // One after the other: inside a transaction they share one connection.
    const status = await count('status', 'status')
    const channel = await count('channel', 'channel')
    const paymentMethod = await count('paymentMethod', 'payment_method')
    return { status, channel, paymentMethod }
  }

  /** The history's filters on a query; `except` leaves one of them out (for its counts). */
  private historyQuery(storeId: string, filters: HistoryFilters, except?: HistoryFacet) {
    const [from, to] = (filters.createdAt ?? '~').split('~')
    const search = filters.customerName?.trim()
    const use = (facet: HistoryFacet, values?: string[]) =>
      except !== facet && Boolean(values?.length)

    return Order.query()
      .where({ storeId })
      .if(from, (query) => query.where('business_date', '>=', from))
      .if(to, (query) => query.where('business_date', '<=', to))
      .if(use('status', filters.status), (query) => query.whereIn('status', filters.status!))
      .if(use('channel', filters.channel), (query) => query.whereIn('channel', filters.channel!))
      .if(use('paymentMethod', filters.paymentMethod), (query) =>
        query.whereIn('payment_method', filters.paymentMethod!)
      )
      .if(search, (query) => query.where(matchingSearch(search!)))
  }

  /**
   * "Pagar depois" still open, any day: oldest first (the managers' list),
   * with who sent each one that way.
   */
  async listPayLaterInStore(
    storeId: string,
    filters: {
      customerName?: string
      sort?: PayLaterSort
      page?: number
      perPage?: number
    } = {}
  ) {
    const search = filters.customerName?.trim()
    const [column, direction] = (filters.sort ?? 'createdAt:asc').split(':') as [
      'createdAt' | 'amountDue',
      'asc' | 'desc',
    ]
    return await this.openPayLater(storeId)
      .if(search, (query) => query.where(matchingSearch(search!)))
      .preload('items', (items) => items.preload('addons').orderBy('id'))
      .preload('payLaterBy')
      // Allowlisted: what is still owed, or when it was placed.
      .if(
        column === 'amountDue',
        (query) =>
          query.orderByRaw(`(total - amount_paid) ${direction === 'desc' ? 'desc' : 'asc'}`),
        (query) => query.orderBy('created_at', direction)
      )
      .orderBy('id')
      .paginate(filters.page ?? 1, filters.perPage ?? 20)
  }

  /**
   * The tab's count and the list's summary: how many are open, how much,
   * and who owes the most (one customer per phone, or per name without one).
   */
  async payLaterSummaryInStore(storeId: string) {
    const rows = await this.openPayLater(storeId)
      .select(...debtorColumns(), db.raw('count(*)::int as orders'))
      .groupByRaw(DEBTOR)
      .orderByRaw('due desc, name asc')
      .pojo<{
        debtor: string
        name: string
        phone: string | null
        orders: number
        due: string
        since: Date
      }>()
    const debtors = rows.map((row) => ({
      name: row.name,
      phone: row.phone,
      orders: Number(row.orders),
      due: money(Number(row.due)),
    }))
    return {
      count: debtors.reduce((sum, debtor) => sum + debtor.orders, 0),
      total: money(debtors.reduce((sum, debtor) => sum + debtor.due, 0)),
      customers: debtors.length,
      /** When the oldest open one was placed. */
      since: rows.length
        ? DateTime.fromJSDate(
            new Date(rows.reduce((min, row) => (row.since < min ? row.since : min), rows[0].since))
          ).toISO()
        : null,
      // The ones the counter charges first.
      debtors: debtors.slice(0, 12),
    }
  }

  /**
   * "Pagar depois" still open, by customer (one per phone, or per name
   * without one, as in the summary): what each owes and since when, with
   * their open orders oldest first. `search` finds a customer by name,
   * phone or an order's number; `customer` only by name or the phone's end.
   * `found`: the orders and what is owed on every page, not only this one.
   */
  async listPayLaterCustomersInStore(
    storeId: string,
    filters: {
      search?: string
      customer?: string
      sort?: PayLaterCustomerSort
      page?: number
      perPage?: number
    } = {}
  ) {
    const search = filters.search?.trim()
    const customer = filters.customer?.trim()
    const page = filters.page ?? 1
    const perPage = filters.perPage ?? 20
    // The search only finds the customers: what they owe counts all their open orders.
    const hits =
      search || customer
        ? await this.openPayLater(storeId)
            .if(search, (query) => query.where(matchingSearch(search!)))
            .if(customer, (query) => query.where(matchingCustomer(customer!)))
            .select(db.raw(`distinct ${DEBTOR} as debtor`))
            .pojo<{ debtor: string }>()
        : null
    const found = hits?.map((row) => row.debtor) ?? null
    const matching = () =>
      this.openPayLater(storeId).if(found, (query) =>
        query.whereRaw(`${DEBTOR} = any(?)`, [found!])
      )
    const grouped = matching()
      .select(...debtorColumns())
      .groupByRaw(DEBTOR)
    const order = {
      // `debtor` last: a stable order for the pages (ties would repeat or skip customers).
      'due:desc': 'due desc, since asc, debtor asc',
      'since:asc': 'since asc, due desc, debtor asc',
      'name:asc': 'lower((array_agg(customer_name order by created_at desc))[1]) asc, debtor asc',
    }[filters.sort ?? 'due:desc']
    const rows = await grouped
      .orderByRaw(order)
      .limit(perPage)
      .offset((page - 1) * perPage)
      .pojo<{ debtor: string; name: string; phone: string | null; due: string; since: Date }>()
    const [{ total, count, due }] = await matching()
      .select(
        db.raw(`count(distinct ${DEBTOR})::int as total`),
        db.raw('count(*)::int as count'),
        db.raw('coalesce(sum(total - amount_paid), 0) as due')
      )
      .pojo<{ total: number; count: number; due: string }>()
    const keys = rows.map((row) => row.debtor)
    const orders = keys.length
      ? await this.openPayLater(storeId)
          .whereRaw(`${DEBTOR} = any(?)`, [keys])
          .preload('items', (items) => items.preload('addons').orderBy('id'))
          .preload('payLaterBy')
          .orderBy('created_at', 'asc')
          .orderBy('id')
      : []
    const lastPage = Math.max(1, Math.ceil(Number(total) / perPage))
    return {
      data: rows.map((row) => ({
        key: row.debtor,
        name: row.name,
        phone: row.phone,
        due: money(Number(row.due)),
        since: DateTime.fromJSDate(new Date(row.since)).toISO()!,
        orders: orders.filter((open) => debtorOf(open) === row.debtor),
      })),
      found: { orders: Number(count), due: money(Number(due)) },
      meta: {
        total: Number(total),
        perPage,
        currentPage: page,
        lastPage,
        firstPage: 1,
      },
    }
  }

  /** "Pagar depois" still open: not paid, not cancelled. */
  private openPayLater(storeId: string) {
    return Order.query()
      .where({ storeId })
      .whereNotNull('payLaterAt')
      .whereNot('paymentStatus', PaymentStatus.PAID)
      .whereNot('status', OrderStatus.CANCELLED)
  }
}
