import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type Addon from '#models/addon'
import Item from '#models/item'

/** One recipe row: what one unit of an item or add-on takes of an ingredient. */
export type RecipeRow = { ownerId: string; ingredientId: number; quantity: number }

const TABLES = { item: 'item_ingredients', addon: 'addon_ingredients' } as const
const KEYS = { item: 'item_id', addon: 'addon_id' } as const

/**
 * Recipes (`item_ingredients`, `addon_ingredients`). Their rows only ever
 * name ingredients of the owner's store (`InventoryService.setRecipe`
 * checks), so reads by the owner's ids stay in its store.
 */
export default class RecipeRepository {
  /** The recipe rows of these items or add-ons, with the store's ingredients only. */
  async rowsInStore(
    storeId: string,
    kind: 'item' | 'addon',
    ids: string[],
    trx?: TransactionClientContract
  ): Promise<RecipeRow[]> {
    if (ids.length === 0) return []
    const rows = await (trx ?? db)
      .from(`${TABLES[kind]} as r`)
      .join('ingredients as i', 'i.id', 'r.ingredient_id')
      .where('i.store_id', storeId)
      .whereIn(`r.${KEYS[kind]}`, ids)
      .select('r.*')
    return rows.map((row) => ({
      ownerId: row[KEYS[kind]],
      ingredientId: Number(row.ingredient_id),
      quantity: Number(row.quantity),
    }))
  }

  /**
   * How many units of each item or add-on of the store the stock still makes:
   * its scarcest ingredient decides. Only those with a recipe.
   */
  async capacitiesInStore(
    storeId: string,
    kind: 'item' | 'addon',
    trx?: TransactionClientContract
  ) {
    const key = KEYS[kind]
    const rows = await (trx ?? db)
      .from(`${TABLES[kind]} as r`)
      .join('ingredients as i', 'i.id', 'r.ingredient_id')
      .where('i.store_id', storeId)
      .where('r.quantity', '>', 0)
      .groupBy(`r.${key}`)
      .select(`r.${key} as id`)
      .select(db.raw('greatest(min(floor(i.stock_quantity / r.quantity)), 0)::int as units'))
    return new Map<string, number>(rows.map((row) => [row.id, row.units]))
  }

  /** Replaces the owner's recipe with these quantities per ingredient. */
  async replace(
    owner: Item | Addon,
    lines: { ingredientId: number; quantity: number }[],
    trx: TransactionClientContract
  ) {
    const rows = Object.fromEntries(
      lines.map((line) => [line.ingredientId, { quantity: line.quantity }])
    )
    // Two relations of the same shape that TypeScript can't call as one.
    const recipe =
      owner instanceof Item
        ? owner.useTransaction(trx).related('ingredients')
        : owner.useTransaction(trx).related('ingredients')
    await recipe.sync(rows)
  }
}
