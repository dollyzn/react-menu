import { inject } from '@adonisjs/core'
import type PaymentMethod from '#enums/payment_method'
import type CounterPaymentMethod from '#enums/counter_payment_method'
import { ingredientBadge } from '#kitchen/ingredient_icons'
import { money } from '#helpers/money'
import ReportRepository from '#repositories/report_repository'
import {
  averageTicket,
  dailySeries,
  hourlySeries,
  paymentMix,
  reportPeriod,
  type ReportRange,
} from '#reports/sales'

export type { ReportRange as ReportPeriod } from '#reports/sales'

/**
 * Sales reports of a store for a period of business days (inclusive):
 * totals compared with the previous period of the same length, sales per
 * day and hour, best sellers, add-ons/choices, payment and channel mix,
 * the stock the sales consumed and the discounts they gave. The queries are
 * `ReportRepository`'s, the shaping `#reports/sales`.
 */
@inject()
export default class ReportService {
  constructor(private reports: ReportRepository) {}

  async sales(storeId: string, range: ReportRange) {
    const period = reportPeriod(range.from, range.to)
    const [
      current,
      before,
      cancelled,
      units,
      daily,
      hourly,
      items,
      addons,
      receipts,
      open,
      channels,
      stock,
      discounts,
    ] = await Promise.all([
      this.reports.totalsInStore(storeId, period),
      this.reports.totalsInStore(storeId, period.previous),
      this.reports.cancelledInStore(storeId, period),
      this.reports.unitsInStore(storeId, period),
      this.reports.dailyInStore(storeId, period),
      this.reports.ordersByHourInStore(storeId, period),
      this.reports.itemsInStore(storeId, period),
      this.reports.addonsInStore(storeId, period),
      this.reports.receiptsInStore(storeId, period),
      this.reports.openInStore(storeId, period),
      this.reports.channelsInStore(storeId, period),
      this.reports.stockConsumedInStore(storeId, period),
      this.reports.discountsInStore(storeId, period),
    ])

    // By hand: the orders' and the lines' (POS).
    const manual = money(discounts.orderManual + discounts.lineManual)
    return {
      period: { from: period.from, to: period.to, days: period.days },
      previousPeriod: period.previous,
      summary: {
        revenue: current.revenue,
        orders: current.orders,
        averageTicket: averageTicket(current.revenue, current.orders),
        units,
        cancelled,
        previous: before,
      },
      daily: dailySeries(period, daily),
      hourly: hourlySeries(hourly),
      items,
      addons,
      payments: paymentMix(receipts, open).map((row) => ({
        ...row,
        method: row.method as PaymentMethod,
        counterMethod: row.counterMethod as CounterPaymentMethod | null,
      })),
      channels,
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
      discounts: {
        total: money(discounts.coupon + manual + discounts.promotions),
        orders: discounts.orders,
        coupon: discounts.coupon,
        manual,
        promotions: discounts.promotions,
        surcharges: discounts.surcharges,
        byCoupon: discounts.byCoupon,
        byPromotion: discounts.byPromotion,
      },
    }
  }
}
