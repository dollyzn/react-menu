import db from '@adonisjs/lucid/services/db'
import type { DateTime } from 'luxon'
import OrderChannel from '#enums/order_channel'
import OrderStatus from '#enums/order_status'
import StockMovementType from '#enums/stock_movement_type'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { containing } from '#helpers/like'
import { moneyOf } from '#helpers/money'
import { NOT_SALES, type ReportRange } from '#reports/sales'

const HOUR_OF = 'extract(hour from created_at at time zone ?)::int'

/**
 * The aggregates behind the sales reports, the overview and Pipo's sales
 * tools, all of one store. Sales are orders not in `NOT_SALES`, counted on
 * their business day; everything is summed in SQL.
 */
export default class ReportRepository {
  /** The store's sales of the range (up to `until`, the same time another day). */
  private sales(storeId: string, range: ReportRange, until?: DateTime) {
    return db
      .from('orders')
      .where('store_id', storeId)
      .whereBetween('business_date', [range.from, range.to])
      .whereNotIn('status', NOT_SALES)
      .if(until, (query) => query.where('created_at', '<=', until!.toSQL()!))
  }

  async totalsInStore(storeId: string, range: ReportRange, until?: DateTime) {
    const [row] = await this.sales(storeId, range, until)
      .count('* as orders')
      .sum('total as revenue')
    return { orders: Number(row.orders), revenue: moneyOf(row.revenue) }
  }

  /**
   * Sales cancelled in the range. An order cancelled while it waited for
   * its payment (an online Pix never paid, a POS order discarded before the
   * machine charged it) was never a sale, so it isn't one lost either.
   */
  async cancelledInStore(storeId: string, range: ReportRange) {
    const row = await db
      .from('orders')
      .where('store_id', storeId)
      .whereBetween('business_date', [range.from, range.to])
      .where('status', OrderStatus.CANCELLED)
      .whereNotExists((query) =>
        query.from('order_status_histories as h').whereColumn('h.order_id', 'orders.id').where({
          'h.to_status': OrderStatus.CANCELLED,
          'h.from_status': OrderStatus.PENDING_PAYMENT,
        })
      )
      .count('* as orders')
      .sum('total as value')
      .first()
    return { orders: Number(row?.orders ?? 0), value: moneyOf(row?.value) }
  }

  async unitsInStore(storeId: string, range: ReportRange) {
    const row = await this.sales(storeId, range)
      .join('order_items', 'order_items.order_id', 'orders.id')
      .sum('order_items.quantity as units')
      .first()
    return Number(row?.units ?? 0)
  }

  async dailyInStore(storeId: string, range: ReportRange) {
    return await this.sales(storeId, range)
      .select(db.raw(`to_char(business_date, 'YYYY-MM-DD') as date`))
      .count('* as orders')
      .sum('total as revenue')
      .groupBy('business_date')
  }

  async ordersByHourInStore(storeId: string, range: ReportRange) {
    return await this.sales(storeId, range)
      .select(db.raw(`${HOUR_OF} as hour`, [BUSINESS_TIMEZONE]))
      .count('* as orders')
      .groupByRaw('1')
  }

  async revenueByHourInStore(storeId: string, date: string) {
    return await this.sales(storeId, { from: date, to: date })
      .select(db.raw(`${HOUR_OF} as hour`, [BUSINESS_TIMEZONE]))
      .sum('total as revenue')
      .groupByRaw('1')
  }

  /** The items sold, most units first (`limit` for a top list). */
  async itemsInStore(storeId: string, range: ReportRange, limit?: number) {
    const rows = await this.sales(storeId, range)
      .join('order_items', 'order_items.order_id', 'orders.id')
      .select('order_items.name')
      .sum('order_items.quantity as quantity')
      .sum('order_items.total as revenue')
      .groupBy('order_items.name')
      .orderBy('quantity', 'desc')
      .orderBy('order_items.name', 'asc')
      .if(limit, (query) => query.limit(limit!))
    return rows.map((row) => ({
      name: row.name as string,
      quantity: Number(row.quantity),
      revenue: moneyOf(row.revenue),
    }))
  }

  /** Add-ons and choices taken most, with what they added. */
  async addonsInStore(storeId: string, range: ReportRange, limit = 15) {
    const rows = await this.sales(storeId, range)
      .join('order_items', 'order_items.order_id', 'orders.id')
      .join('order_item_addons', 'order_item_addons.order_item_id', 'order_items.id')
      .select('order_item_addons.name')
      .sum('order_items.quantity as quantity')
      .select(db.raw('sum(order_items.quantity * order_item_addons.unit_price) as revenue'))
      .groupBy('order_item_addons.name')
      .orderBy('quantity', 'desc')
      .orderBy('order_item_addons.name', 'asc')
      .limit(limit)
    return rows.map((row) => ({
      name: row.name as string,
      quantity: Number(row.quantity),
      revenue: moneyOf(row.revenue),
    }))
  }

  /**
   * What the sales received, by how (counter receipts split by how the
   * cashier recorded them; null: before that was kept).
   */
  async receiptsInStore(storeId: string, range: ReportRange) {
    return await db
      .from('order_receipts')
      .whereIn('order_receipts.order_id', this.sales(storeId, range).select('id'))
      .select('order_receipts.payment_method as method', 'order_receipts.counter_method')
      .countDistinct('order_receipts.order_id as orders')
      .sum('order_receipts.amount as revenue')
      .groupBy('order_receipts.payment_method', 'order_receipts.counter_method')
  }

  /** What the sales still owe (received at the counter, whatever came first). */
  async openInStore(storeId: string, range: ReportRange) {
    const row = await this.sales(storeId, range)
      .whereRaw('total > amount_paid')
      .count('* as orders')
      .select(db.raw('sum(total - amount_paid) as revenue'))
      .first()
    return row ?? null
  }

  async channelsInStore(storeId: string, range: ReportRange) {
    const rows = await this.sales(storeId, range)
      .select('channel')
      .count('* as orders')
      .sum('total as revenue')
      .groupBy('channel')
    return rows.map((row) => ({
      channel: row.channel as OrderChannel,
      orders: Number(row.orders),
      revenue: moneyOf(row.revenue),
    }))
  }

  /** Online sales of the day (the conversion's orders). */
  async onlineOrdersInStore(storeId: string, date: string) {
    const row = await this.sales(storeId, { from: date, to: date })
      .where('channel', OrderChannel.ONLINE)
      .count('* as orders')
      .first()
    return Number(row?.orders ?? 0)
  }

  /** Net consumption: what sales took, minus what cancellations put back. */
  async stockConsumedInStore(storeId: string, range: ReportRange) {
    const columns = [
      'ingredients.id',
      'ingredients.name',
      'ingredients.unit',
      'ingredients.icon',
      'ingredients.icon_color',
      'ingredients.icon_label',
    ]
    return await db
      .from('stock_movements')
      .join('ingredients', 'ingredients.id', 'stock_movements.ingredient_id')
      .where('stock_movements.store_id', storeId)
      .whereIn('stock_movements.type', [StockMovementType.CONSUMPTION, StockMovementType.REVERSAL])
      .whereRaw('(stock_movements.created_at at time zone ?)::date between ? and ?', [
        BUSINESS_TIMEZONE,
        range.from,
        range.to,
      ])
      .select(columns)
      .select(db.raw('-sum(stock_movements.quantity) as consumed'))
      .groupBy(columns)
      .havingRaw('-sum(stock_movements.quantity) > 0')
      .orderBy('consumed', 'desc')
  }

  /**
   * What the sales gave away (ADR 0029): the coupons', the order's and the
   * lines' discounts by hand, the promotions' (price before − price paid,
   * plus the units "Leve N, pague M" freed), how many orders got any, the
   * surcharges, and the coupons and promotions used most.
   */
  async discountsInStore(storeId: string, range: ReportRange) {
    const promoLines = () =>
      this.sales(storeId, range)
        .join('order_items', 'order_items.order_id', 'orders.id')
        .whereNotNull('order_items.list_unit_price')
    const savings =
      'sum((order_items.list_unit_price - order_items.unit_price) * order_items.quantity + order_items.promotion_discount)'
    const [[orders], [lines], [promotion], coupons, promotions] = await Promise.all([
      this.sales(storeId, range).select(
        db.raw('coalesce(sum(coupon_discount), 0) as coupon'),
        db.raw('coalesce(sum(manual_discount), 0) as manual'),
        db.raw('coalesce(sum(surcharge), 0) as surcharge'),
        db.raw('count(*) filter (where surcharge > 0) as surcharged'),
        db.raw(
          `count(*) filter (where coupon_discount > 0 or manual_discount > 0 or exists (
              select 1 from order_items oi where oi.order_id = orders.id
                and (oi.list_unit_price is not null or oi.discount > 0)
            )) as orders`
        )
      ),
      this.sales(storeId, range)
        .join('order_items', 'order_items.order_id', 'orders.id')
        .select(db.raw('coalesce(sum(order_items.discount), 0) as discount')),
      promoLines().select(db.raw(`coalesce(${savings}, 0) as savings`)),
      this.sales(storeId, range)
        .whereNotNull('coupon_code')
        .select('coupon_code')
        .count('* as orders')
        .sum('coupon_discount as discount')
        .groupBy('coupon_code')
        .orderBy('orders', 'desc')
        .orderBy('coupon_code', 'asc')
        .limit(10),
      promoLines()
        .select('order_items.promotion_name as name')
        .sum('order_items.quantity as units')
        .select(db.raw(`${savings} as discount`))
        .groupBy('order_items.promotion_name')
        .orderBy('units', 'desc')
        .limit(10),
    ])
    return {
      coupon: moneyOf(orders?.coupon),
      orderManual: moneyOf(orders?.manual),
      lineManual: moneyOf(lines?.discount),
      promotions: moneyOf(promotion?.savings),
      orders: Number(orders?.orders ?? 0),
      surcharges: { total: moneyOf(orders?.surcharge), orders: Number(orders?.surcharged ?? 0) },
      byCoupon: coupons.map((row) => ({
        code: row.coupon_code as string,
        orders: Number(row.orders),
        discount: moneyOf(row.discount),
      })),
      byPromotion: promotions.map((row) => ({
        name: (row.name as string | null) ?? 'Promoção',
        units: Number(row.units),
        discount: moneyOf(row.discount),
      })),
    }
  }

  /** Units and revenue per day of the items whose name contains `query` (Pipo's `item_sales`). */
  async itemSalesInStore(storeId: string, query: string, range: ReportRange) {
    return await this.sales(storeId, range)
      .join('order_items', 'order_items.order_id', 'orders.id')
      .whereILike('order_items.name', containing(query))
      .select('order_items.name')
      .select(db.raw(`to_char(orders.business_date, 'YYYY-MM-DD') as date`))
      .sum('order_items.quantity as units')
      .sum('order_items.total as revenue')
      .groupBy('order_items.name', 'orders.business_date')
  }

  /** Today's open orders by status (the board's day, so "Abrir pedidos" shows these numbers). */
  async queueInStore(storeId: string, date: string) {
    const rows = await db
      .from('orders')
      .where('store_id', storeId)
      .whereIn('status', [
        OrderStatus.PENDING_PAYMENT,
        OrderStatus.RECEIVED,
        OrderStatus.PREPARING,
        OrderStatus.READY,
      ])
      .where('business_date', date)
      .select('status')
      .count('* as orders')
      .groupBy('status')
    const count = (status: OrderStatus) =>
      Number(rows.find((row) => row.status === status)?.orders ?? 0)
    return {
      pendingPayment: count(OrderStatus.PENDING_PAYMENT),
      received: count(OrderStatus.RECEIVED),
      preparing: count(OrderStatus.PREPARING),
      ready: count(OrderStatus.READY),
    }
  }

  /**
   * The kitchen's time today: from reaching it ("received": paid, or taken
   * at the counter) to ready; an online order's wait for the payment doesn't
   * count.
   */
  async prepTimeInStore(storeId: string, date: string) {
    const row = await this.sales(storeId, { from: date, to: date })
      .whereNotNull('ready_at')
      .select(
        db.raw(
          `avg(extract(epoch from ready_at - coalesce(
            (select min(h.created_at) from order_status_histories h
              where h.order_id = orders.id and h.to_status = ?),
            created_at
          ))) / 60 as minutes`,
          [OrderStatus.RECEIVED]
        )
      )
      .count('* as orders')
      .first()
    return { minutes: row?.minutes ?? null, orders: Number(row?.orders ?? 0) }
  }

  /** Visits to the online menu between two moments. */
  async visitsInStore(storeId: string, from: DateTime, to: DateTime) {
    const [row] = await db
      .from('store_view_counts')
      .where('store_id', storeId)
      .where('hour', '>=', from.toUTC().toSQL()!)
      .where('hour', '<=', to.toUTC().toSQL()!)
      .sum('count as total')
    return Number(row?.total ?? 0)
  }

  /** Visits per business day since `from`. */
  async visitsByDayInStore(storeId: string, from: DateTime) {
    const rows = await db
      .from('store_view_counts')
      .where('store_id', storeId)
      .where('hour', '>=', from.toUTC().toSQL()!)
      .select(db.raw(`to_char(hour at time zone ?, 'YYYY-MM-DD') as date`, [BUSINESS_TIMEZONE]))
      .sum('count as total')
      .groupByRaw('1')
    return new Map(rows.map((row) => [row.date as string, Number(row.total)]))
  }

  /** Ingredients at or below their minimum, the emptiest first. */
  async lowStockInStore(storeId: string) {
    return await db
      .from('ingredients')
      .where('store_id', storeId)
      .where('min_stock', '>', 0)
      .whereRaw('stock_quantity <= min_stock')
      .select(
        'id',
        'name',
        'unit',
        'icon',
        'icon_color',
        'icon_label',
        'stock_quantity',
        'min_stock'
      )
      .orderByRaw('stock_quantity / min_stock asc')
  }

  /** The menu's items, for its health. */
  async menuItemsInStore(storeId: string) {
    const rows = await db
      .from('items')
      .join('categories', 'categories.id', 'items.category_id')
      .where('categories.store_id', storeId)
      .select('items.id', 'items.is_available', 'items.photo_url')
    return rows.map((row) => ({
      id: row.id as string,
      isAvailable: Boolean(row.is_available),
      photoUrl: row.photo_url as string | null,
    }))
  }
}
