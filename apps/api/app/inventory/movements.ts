import StockMovementType from '#enums/stock_movement_type'
import AppException from '#exceptions/app_exception'

/**
 * Manual stock entries (pure): what a purchase, a waste or a count does to
 * an ingredient's stock. `InventoryService` loads the ingredients, applies
 * them and records the movements; the assistant's card previews the same.
 */

/** Quantities keep three decimals (grams of a kilo, millilitres of a litre). */
export const roundQuantity = (value: number) => Math.round(value * 1000) / 1000

/** How much an entry moves the stock: a purchase adds, a waste takes, a count sets it. */
export function movementDelta(type: StockMovementType, quantity: number, current: number) {
  if (type === StockMovementType.PURCHASE) return quantity
  if (type === StockMovementType.WASTE) return -quantity
  return quantity - current
}

/** The stock once the entry is in. */
export function stockAfter(type: StockMovementType, quantity: number, current: number) {
  return roundQuantity(current + movementDelta(type, quantity, current))
}

/** Entries recorded together name each ingredient once (the card shows one line per ingredient). */
export function assertOneEntryPerIngredient(entries: { ingredientId: number }[]) {
  const ids = entries.map((entry) => entry.ingredientId)
  if (new Set(ids).size !== ids.length) {
    throw new AppException(
      'Um insumo apareceu duas vezes: junte numa movimentação só.',
      422,
      'E_DUPLICATE_INGREDIENT'
    )
  }
}
