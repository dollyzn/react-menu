import PaymentMethod from '#enums/payment_method'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import OrderStatus from '#enums/order_status'
import StockMovementType from '#enums/stock_movement_type'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { ingredientBadge } from '#kitchen/ingredient_icons'
import { moneyOf as money } from '#helpers/money'

/** Orders that count as sales: they reached the kitchen (paid online, or taken at the counter). */
const NOT_SALES = [OrderStatus.PENDING_PAYMENT, OrderStatus.CANCELLED]

export type ReportPeriod = { from: string; to: string }

/**
 * Sales reports of a store for a period of business days (inclusive):
 * totals compared with the previous period of the same length, sales per
 * day and hour, best sellers, add-ons/choices, payment and channel mix,
 * and the stock the sales consumed. Everything is aggregated in SQL.
 */
export default class ReportService {
  async sales(storeId: string, period: ReportPeriod) {
    const from = DateTime.fromISO(period.from, { zone: BUSINESS_TIMEZONE })
    const to = DateTime.fromISO(period.to, { zone: BUSINESS_TIMEZONE })
    const days = Math.round(to.diff(from, 'days').days) + 1
    const previous = {
      from: from.minus({ days }).toISODate()!,
      to: from.minus({ days: 1 }).toISODate()!,
    }

    const sales = (range: ReportPeriod) =>
      db
        .from('orders')
        .where('store_id', storeId)
        .whereBetween('business_date', [range.from, range.to])
        .whereNotIn('status', NOT_SALES)

    const totals = async (range: ReportPeriod) => {
      const [row] = await sales(range).count('* as orders').sum('total as revenue')
      return { orders: Number(row.orders), revenue: money(row.revenue) }
    }

    const [
      current,
      before,
      cancelled,
      units,
      daily,
      hourly,
      items,
      addons,
      payments,
      channels,
      stock,
      discounts,
    ] = await Promise.all([
      totals(period),
      totals(previous),
      db
        .from('orders')
        .where('store_id', storeId)
        .whereBetween('business_date', [period.from, period.to])
        .where('status', OrderStatus.CANCELLED)
        .count('* as orders')
        .sum('total as value')
        .first(),
      sales(period)
        .join('order_items', 'order_items.order_id', 'orders.id')
        .sum('order_items.quantity as units')
        .first(),
      sales(period)
        .select(db.raw(`to_char(business_date, 'YYYY-MM-DD') as date`))
        .count('* as orders')
        .sum('total as revenue')
        .groupBy('business_date'),
      sales(period)
        .select(
          db.raw(`extract(hour from created_at at time zone ?)::int as hour`, [BUSINESS_TIMEZONE])
        )
        .count('* as orders')
        .groupByRaw('1'),
      sales(period)
        .join('order_items', 'order_items.order_id', 'orders.id')
        .select('order_items.name')
        .sum('order_items.quantity as quantity')
        .sum('order_items.total as revenue')
        .groupBy('order_items.name')
        .orderBy('quantity', 'desc')
        .orderBy('order_items.name', 'asc'),
      sales(period)
        .join('order_items', 'order_items.order_id', 'orders.id')
        .join('order_item_addons', 'order_item_addons.order_item_id', 'order_items.id')
        .select('order_item_addons.name')
        .sum('order_items.quantity as quantity')
        .select(db.raw('sum(order_items.quantity * order_item_addons.unit_price) as revenue'))
        .groupBy('order_item_addons.name')
        .orderBy('quantity', 'desc')
        .orderBy('order_item_addons.name', 'asc')
        .limit(15),
      // What was received, by how (an order paid in two goes, cash and then
      // Pix for items added later, counts in both), with counter payments
      // split by how the cashier recorded them (null: before that was kept);
      // then what hasn't been received yet (paid at pickup, still open).
      Promise.all([
        db
          .from('order_receipts')
          .whereIn('order_receipts.order_id', sales(period).select('id'))
          .select('order_receipts.payment_method as method', 'order_receipts.counter_method')
          .countDistinct('order_receipts.order_id as orders')
          .sum('order_receipts.amount as revenue')
          .groupBy('order_receipts.payment_method', 'order_receipts.counter_method'),
        // One row: whatever its first method, the rest is received at the counter.
        sales(period)
          .whereRaw('total > amount_paid')
          .count('* as orders')
          .select(db.raw('sum(total - amount_paid) as revenue')),
      ]).then(([received, [open]]) =>
        [
          ...received.map((row) => ({ ...row, paid: true })),
          ...(Number(open?.orders ?? 0) > 0
            ? [{ ...open, method: PaymentMethod.COUNTER, counter_method: null, paid: false }]
            : []),
        ].sort((a, b) => Number(b.revenue) - Number(a.revenue))
      ),
      sales(period)
        .select('channel')
        .count('* as orders')
        .sum('total as revenue')
        .groupBy('channel'),
      // Net consumption in the period: what sales took, minus what cancellations put back.
      db
        .from('stock_movements')
        .join('ingredients', 'ingredients.id', 'stock_movements.ingredient_id')
        .where('stock_movements.store_id', storeId)
        .whereIn('stock_movements.type', [
          StockMovementType.CONSUMPTION,
          StockMovementType.REVERSAL,
        ])
        .whereRaw('(stock_movements.created_at at time zone ?)::date between ? and ?', [
          BUSINESS_TIMEZONE,
          period.from,
          period.to,
        ])
        .select(
          'ingredients.id',
          'ingredients.name',
          'ingredients.unit',
          'ingredients.icon',
          'ingredients.icon_color',
          'ingredients.icon_label'
        )
        .select(db.raw('-sum(stock_movements.quantity) as consumed'))
        .groupBy(
          'ingredients.id',
          'ingredients.name',
          'ingredients.unit',
          'ingredients.icon',
          'ingredients.icon_color',
          'ingredients.icon_label'
        )
        .havingRaw('-sum(stock_movements.quantity) > 0')
        .orderBy('consumed', 'desc'),
      this.discounts(sales(period)),
    ])

    const byDate = new Map(daily.map((row) => [row.date, row]))
    const byHour = new Map(hourly.map((row) => [Number(row.hour), Number(row.orders)]))

    return {
      period: { ...period, days },
      previousPeriod: previous,
      summary: {
        revenue: current.revenue,
        orders: current.orders,
        averageTicket: current.orders ? money(current.revenue / current.orders) : 0,
        units: Number(units?.units ?? 0),
        cancelled: { orders: Number(cancelled?.orders ?? 0), value: money(cancelled?.value) },
        previous: before,
      },
      daily: Array.from({ length: days }, (_, offset) => {
        const date = from.plus({ days: offset }).toISODate()!
        const row = byDate.get(date)
        return { date, orders: Number(row?.orders ?? 0), revenue: money(row?.revenue) }
      }),
      hourly: Array.from({ length: 24 }, (_, hour) => ({ hour, orders: byHour.get(hour) ?? 0 })),
      items: items.map((row) => ({
        name: row.name,
        quantity: Number(row.quantity),
        revenue: money(row.revenue),
      })),
      addons: addons.map((row) => ({
        name: row.name,
        quantity: Number(row.quantity),
        revenue: money(row.revenue),
      })),
      payments: payments.map((row) => ({
        method: row.method,
        counterMethod: row.counter_method ?? null,
        paid: Boolean(row.paid),
        orders: Number(row.orders),
        revenue: money(row.revenue),
      })),
      channels: channels.map((row) => ({
        channel: row.channel,
        orders: Number(row.orders),
        revenue: money(row.revenue),
      })),
      stock: stock.map((row) => ({
        ingredientId: row.id,
        name: row.name,
        unit: row.unit,
        badge: ingredientBadge(row.name, {
          icon: row.icon,
          iconColor: row.icon_color,
          iconLabel: row.icon_label,
        }),
        consumed: Math.round(Number(row.consumed) * 1000) / 1000,
      })),
      discounts,
    }
  }

  /**
   * What the sales gave away (ADR 0029): the coupons' and the manual
   * discounts (on the order and on lines at the POS), the promotions' (price
   * before − price on each line), the orders that got any, and the coupons
   * and promotions used most; and the surcharges added by hand.
   */
  private async discounts(sales: ReturnType<typeof db.from>) {
    const promoLines = () =>
      sales
        .clone()
        .join('order_items', 'order_items.order_id', 'orders.id')
        .whereNotNull('order_items.list_unit_price')
    const [[orderLevel], [lineLevel], [promotion], coupons, promotions] = await Promise.all([
      sales.clone().select(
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
      sales
        .clone()
        .join('order_items', 'order_items.order_id', 'orders.id')
        .select(db.raw('coalesce(sum(order_items.discount), 0) as discount')),
      promoLines().select(
        db.raw(
          'coalesce(sum((order_items.list_unit_price - order_items.unit_price) * order_items.quantity + order_items.promotion_discount), 0) as savings'
        )
      ),
      sales
        .clone()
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
        .select(
          db.raw(
            'sum((order_items.list_unit_price - order_items.unit_price) * order_items.quantity + order_items.promotion_discount) as discount'
          )
        )
        .groupBy('order_items.promotion_name')
        .orderBy('units', 'desc')
        .limit(10),
    ])
    const coupon = money(orderLevel?.coupon)
    // By hand: the orders' and the lines' (POS).
    const manual = money(Number(orderLevel?.manual ?? 0) + Number(lineLevel?.discount ?? 0))
    const promotionTotal = money(promotion?.savings)
    return {
      total: money(coupon + manual + promotionTotal),
      orders: Number(orderLevel?.orders ?? 0),
      coupon,
      manual,
      promotions: promotionTotal,
      surcharges: {
        total: money(orderLevel?.surcharge),
        orders: Number(orderLevel?.surcharged ?? 0),
      },
      byCoupon: coupons.map((row) => ({
        code: row.coupon_code as string,
        orders: Number(row.orders),
        discount: money(row.discount),
      })),
      byPromotion: promotions.map((row) => ({
        name: (row.name as string | null) ?? 'Promoção',
        units: Number(row.units),
        discount: money(row.discount),
      })),
    }
  }
}
