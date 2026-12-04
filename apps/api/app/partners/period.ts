import { DateTime } from 'luxon'

/**
 * Business-day periods of the partners' screens, as "YYYY-MM-DD" text: what
 * the data tables send and the database compares. Pure, unit-tested.
 */

/** A "from~to" period (either side may be empty or not a real day: then that side is open). */
export function period(value?: string | string[]) {
  const [from, to] = ([value ?? []].flat()[0] ?? '~').split('~')
  // A real day only: anything else is no limit on that side (never a database error).
  const day = (part?: string) =>
    part && /^\d{4}-\d{2}-\d{2}$/.test(part) && DateTime.fromISO(part).isValid ? part : undefined
  return { from: day(from), to: day(to) }
}

/** Calendar math on "YYYY-MM-DD" (UTC noon: no timezone or DST shifts). */
export function addDays(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

/** How many days a period has, both ends included. */
export function daysBetween(from: string, to: string) {
  return (
    Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000) + 1
  )
}

/** The period of the same length just before this one ("compared with the previous days"). */
export function previousPeriod(range: { from: string; to: string }) {
  const days = daysBetween(range.from, range.to)
  return { from: addDays(range.from, -days), to: addDays(range.from, -1) }
}

/** A `YYYY-MM-DD` day as Vine gives it (a Date at local midnight) or as text. */
export function asDay(value: Date | string) {
  if (typeof value === 'string') return value.slice(0, 10)
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
}
