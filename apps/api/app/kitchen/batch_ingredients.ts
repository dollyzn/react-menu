import type { IngredientBadge } from '@react-menu/contracts'
import type IngredientUnit from '#enums/ingredient_unit'
import { ingredientBadge } from '#kitchen/ingredient_icons'

/** One ingredient of a recipe (an item's or an add-on's), as the kitchen reads it. */
export type RecipeRow = {
  name: string
  unit: IngredientUnit
  icon: string | null
  icon_color: string | null
  icon_label: string | null
  /** Per unit made: a decimal column, read as text. */
  quantity: string
}

const round3 = (value: number) => Math.round(value * 1000) / 1000

/**
 * What to set apart for a batch: the recipe rows of its item and add-ons,
 * summed by ingredient and multiplied by how many are made, each with its
 * badge ("Separe para os 3").
 */
export function batchIngredients(rows: RecipeRow[], quantity: number) {
  const totals = new Map<
    string,
    { name: string; unit: IngredientUnit; badge: IngredientBadge; quantity: number }
  >()
  for (const row of rows) {
    const current = totals.get(row.name) ?? {
      name: row.name,
      unit: row.unit,
      badge: ingredientBadge(row.name, {
        icon: row.icon,
        iconColor: row.icon_color,
        iconLabel: row.icon_label,
      }),
      quantity: 0,
    }
    current.quantity = round3(current.quantity + Number(row.quantity) * quantity)
    totals.set(row.name, current)
  }
  return [...totals.values()]
}
