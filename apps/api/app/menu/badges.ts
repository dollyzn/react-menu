import type { DateTime } from 'luxon'

/**
 * The public menu's badges, from the store's own data (pure; the menu
 * service loads and calls them): "Mais pedido hoje" for today's best
 * sellers and "Novo" for items added lately. Running out is the stock's
 * `stockLeft` ("Restam 3"), not a badge here.
 */

/** How many items can be "Mais pedido hoje" at once. */
export const POPULAR_TOP = 3
/** Units an item sells today before it can be one (the first orders of the day say little). */
export const POPULAR_MIN_UNITS = 3
/** An item is "Novo" for this long after it was added. */
export const NEW_FOR_DAYS = 14
/** Items added this soon after the store's first one are its opening menu, never "Novo". */
export const OPENING_MENU_DAYS = 3

/** Today's best sellers: the top items by units, each with enough of them. */
export function popularToday(sold: { itemId: string; units: number }[]): Set<string> {
  return new Set(
    sold
      .filter((row) => row.units >= POPULAR_MIN_UNITS)
      .sort((a, b) => b.units - a.units || a.itemId.localeCompare(b.itemId))
      .slice(0, POPULAR_TOP)
      .map((row) => row.itemId)
  )
}

/**
 * Added in the last two weeks, and not with the store's opening menu (a
 * store set up last week would otherwise show "Novo" everywhere).
 */
export function isNewItem(createdAt: DateTime, firstItemAt: DateTime, now: DateTime) {
  return (
    createdAt > now.minus({ days: NEW_FOR_DAYS }) &&
    createdAt > firstItemAt.plus({ days: OPENING_MENU_DAYS })
  )
}
