import type { DateTime } from 'luxon'

/**
 * The public menu's badges, from the store's own data (pure; the menu
 * service loads and calls them): "Mais pedido hoje" for today's best
 * sellers and "Novo" for items added lately. Running out is the stock's
 * `stockLeft` ("Restam 3"), not a badge here.
 */

/** How many items are "Mais pedido hoje": the top three… */
export const POPULAR_TOP = 3
/** …and those tied with the third, unless that makes more than this (then the tie gets none). */
export const POPULAR_MAX = 5
/** Units an item sells today before it can be one (the first orders of the day say little). */
export const POPULAR_MIN_UNITS = 3
/** An item is "Novo" for this long after it was added. */
export const NEW_FOR_DAYS = 14
/** Items added this soon after the store's first one are its opening menu, never "Novo". */
export const OPENING_MENU_DAYS = 3

/**
 * Today's best sellers: the top items by units, each with enough of them.
 * Items that sold as much as one with the badge get it too (never one left
 * out by chance), up to `POPULAR_MAX`; past that, the tie at the bottom gets
 * none.
 */
export function popularToday(sold: { itemId: string; units: number }[]): Set<string> {
  const ranked = sold
    .filter((row) => row.units >= POPULAR_MIN_UNITS)
    .sort((a, b) => b.units - a.units)
  if (ranked.length <= POPULAR_TOP) return new Set(ranked.map((row) => row.itemId))
  const cutoff = ranked[POPULAR_TOP - 1].units
  const withTies = ranked.filter((row) => row.units >= cutoff)
  const chosen =
    withTies.length <= POPULAR_MAX ? withTies : ranked.filter((row) => row.units > cutoff)
  return new Set(chosen.map((row) => row.itemId))
}

/**
 * When the store's menu was set up: by when half of today's items existed
 * (the median). Not the oldest item: one test item made weeks before the
 * real menu would make the whole menu "Novo". Null without items.
 */
export function openingMenuAt(createdAts: DateTime[]): DateTime | null {
  if (createdAts.length === 0) return null
  const sorted = [...createdAts].sort((a, b) => a.toMillis() - b.toMillis())
  return sorted[Math.floor((sorted.length - 1) / 2)]
}

/**
 * Added in the last two weeks, and not with the store's opening menu
 * (`openingMenuAt`; a store set up last week would otherwise show "Novo"
 * everywhere).
 */
export function isNewItem(createdAt: DateTime, openedAt: DateTime, now: DateTime) {
  return (
    createdAt > now.minus({ days: NEW_FOR_DAYS }) &&
    createdAt > openedAt.plus({ days: OPENING_MENU_DAYS })
  )
}
