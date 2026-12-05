import { DateTime } from 'luxon'
import type User from '#models/user'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'

/**
 * The periods and people of Pipo's numbers (the store's insights, the super
 * users' screens). Pure: the repositories read the rows.
 */

/** A period: [from, to). */
export type Period = { from: DateTime; to: DateTime }

/** The last `days` days up to `now` and the same number of days before them. */
export function periodsOf(days: number, now = DateTime.now()) {
  const current: Period = { from: now.minus({ days }), to: now }
  const previous: Period = { from: now.minus({ days: days * 2 }), to: current.from }
  return { current, previous }
}

/** The last `days` business days up to `to` (that day included), as YYYY-MM-DD: a chart without gaps. */
export function businessDays(to: DateTime, days: number) {
  const last = to.setZone(BUSINESS_TIMEZONE).startOf('day')
  return Array.from({ length: days }, (_, index) =>
    last.minus({ days: days - 1 - index }).toISODate()!
  )
}

/** A person as the insights show them (null: an account deleted since). */
export function personRef(user: User | undefined) {
  return user
    ? { id: user.id, name: user.name, email: user.email, avatarUrl: user.avatarUrl }
    : null
}
