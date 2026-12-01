import { DateTime } from 'luxon'

/** Business day boundaries follow the restaurant, not UTC. */
export const BUSINESS_TIMEZONE = 'America/Sao_Paulo'

/**
 * The calendar day a `YYYY-MM-DD` query asked for, in the business timezone.
 * Vine parses it as midnight in the server's own timezone (UTC in
 * production), so it is read by its date parts, not converted (which made
 * "2026-11-10" the 9th in São Paulo).
 */
export function businessDayOf(date: Date) {
  return DateTime.fromObject(
    { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() },
    { zone: BUSINESS_TIMEZONE }
  )
}
