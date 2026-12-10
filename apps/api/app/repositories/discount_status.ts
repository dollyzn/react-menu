import { DateTime } from 'luxon'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { DISCOUNT_STATUSES, type DiscountStatus } from '#types/discount_query'

/**
 * A promotion's or coupon's state as SQL, on a table with `paused_at`,
 * `starts_on` and `ends_on` (ADR 0029): paused wins, then ended, then not
 * started yet; the rest is active (a promotion may still be outside its
 * hours: `running` on the row says so).
 */
export function discountStatusSql(alias: string) {
  const today = DateTime.now().setZone(BUSINESS_TIMEZONE).toISODate()!
  return {
    sql: `case when ${alias}.paused_at is not null then 'paused'
      when ${alias}.ends_on is not null and ${alias}.ends_on < ?::date then 'ended'
      when ${alias}.starts_on is not null and ${alias}.starts_on > ?::date then 'scheduled'
      else 'active' end`,
    bindings: [today, today],
  }
}

/** The statuses asked for, only known ones. */
export function statusesOf(value: string | string[] | undefined): DiscountStatus[] {
  return [value ?? []]
    .flat()
    .filter((status): status is DiscountStatus =>
      DISCOUNT_STATUSES.includes(status as DiscountStatus)
    )
}
