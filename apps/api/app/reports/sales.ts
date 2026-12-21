import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import OrderStatus from '#enums/order_status'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { money, moneyOf } from '#helpers/money'

/**
 * Orders that are not sales: an online order still waiting for its payment,
 * and a cancelled one. Every report, the overview, Pipo and the menu's
 * badges count sales the same way.
 */
export const NOT_SALES = [OrderStatus.PENDING_PAYMENT, OrderStatus.CANCELLED]

/** The longest report: a year, a leap one included. */
export const MAX_REPORT_DAYS = 366

/** Business days "YYYY-MM-DD", inclusive. */
export type ReportRange = { from: string; to: string }

export type ReportPeriod = ReportRange & {
  days: number
  /** The period of the same length right before, to compare with. */
  previous: ReportRange
}

/**
 * The period of business days from `from` to `to` (inclusive) and the one
 * of the same length before it. 422 `E_PERIOD_TOO_LONG` past a year.
 */
export function reportPeriod(from: string, to: string): ReportPeriod {
  const start = DateTime.fromISO(from, { zone: BUSINESS_TIMEZONE })
  const end = DateTime.fromISO(to, { zone: BUSINESS_TIMEZONE })
  const days = Math.round(end.diff(start, 'days').days) + 1
  if (days > MAX_REPORT_DAYS) {
    throw new AppException('Escolha um período de até um ano.', 422, 'E_PERIOD_TOO_LONG')
  }
  return {
    from: start.toISODate()!,
    to: end.toISODate()!,
    days,
    previous: {
      from: start.minus({ days }).toISODate()!,
      to: start.minus({ days: 1 }).toISODate()!,
    },
  }
}

/** Every day of the period, the ones without sales as zeros. */
export function dailySeries(
  period: Pick<ReportPeriod, 'from' | 'days'>,
  rows: { date: string; orders: unknown; revenue: unknown }[]
) {
  const byDate = new Map(rows.map((row) => [row.date, row]))
  const start = DateTime.fromISO(period.from, { zone: BUSINESS_TIMEZONE })
  return Array.from({ length: period.days }, (_, offset) => {
    const date = start.plus({ days: offset }).toISODate()!
    const row = byDate.get(date)
    return { date, orders: Number(row?.orders ?? 0), revenue: moneyOf(row?.revenue) }
  })
}

/** Orders per hour of the day, 0 to 23. */
export function hourlySeries(rows: { hour: unknown; orders: unknown }[]) {
  const byHour = new Map(rows.map((row) => [Number(row.hour), Number(row.orders)]))
  return Array.from({ length: 24 }, (_, hour) => ({ hour, orders: byHour.get(hour) ?? 0 }))
}

/** Revenue up to the end of each hour (the overview's pace). */
export function cumulativeByHour(rows: { hour: unknown; revenue: unknown }[]) {
  const byHour = new Map(rows.map((row) => [Number(row.hour), Number(row.revenue)]))
  let total = 0
  return Array.from({ length: 24 }, (_, hour) => (total = money(total + (byHour.get(hour) ?? 0))))
}

/**
 * Today's pace against the same weekday last week: today's line stops at
 * the current hour, last week's goes through the whole day.
 */
export function paceSeries(
  today: { hour: unknown; revenue: unknown }[],
  lastWeek: { hour: unknown; revenue: unknown }[],
  currentHour: number
) {
  const todayPace = cumulativeByHour(today)
  const lastWeekPace = cumulativeByHour(lastWeek)
  return Array.from({ length: 24 }, (_, hour) => ({
    hour,
    today: hour <= currentHour ? todayPace[hour] : null,
    lastWeek: lastWeekPace[hour],
  }))
}

export const averageTicket = (revenue: number, orders: number) =>
  orders ? money(revenue / orders) : 0

/** Online orders per visit to the menu, at most 100% (null without visits). */
export const conversion = (onlineOrders: number, visits: number) =>
  visits ? Math.min(1, onlineOrders / visits) : null

/** Minutes from the kitchen's receipt to ready, rounded (null: none ready yet). */
export const roundedMinutes = (value: unknown) =>
  value === null || value === undefined ? null : Math.round(Number(value))

/**
 * The menu's health: items, paused by hand, sold out by the stock (on sale
 * but none left to make) and without a photo.
 */
export function menuHealth(
  items: { id: string; isAvailable: boolean; photoUrl: string | null }[],
  capacities: Map<string, number>
) {
  return {
    items: items.length,
    paused: items.filter((item) => !item.isAvailable).length,
    soldOut: items.filter((item) => item.isAvailable && capacities.get(item.id) === 0).length,
    withoutPhoto: items.filter((item) => !item.photoUrl).length,
  }
}

type ReceiptRow = {
  method: string
  counter_method: string | null
  orders: unknown
  revenue: unknown
}

/**
 * Revenue by how it was received (an order paid in two goes counts in
 * both), then what is still to receive at the counter, the largest first.
 */
export function paymentMix(
  received: ReceiptRow[],
  open: { orders: unknown; revenue: unknown } | null
) {
  const rows = received.map((row) => ({
    method: row.method,
    counterMethod: row.counter_method ?? null,
    paid: true,
    orders: Number(row.orders),
    revenue: moneyOf(row.revenue),
  }))
  if (open && Number(open.orders) > 0) {
    rows.push({
      method: 'counter',
      counterMethod: null,
      paid: false,
      orders: Number(open.orders),
      revenue: moneyOf(open.revenue),
    })
  }
  return rows.sort((a, b) => b.revenue - a.revenue)
}
