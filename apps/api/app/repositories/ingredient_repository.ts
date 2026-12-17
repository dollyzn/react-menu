import Ingredient from '#models/ingredient'
import db from '@adonisjs/lucid/services/db'
import type { ModelAdapterOptions, ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AppException from '#exceptions/app_exception'
import { containing, sameText } from '#helpers/like'
import { whereEqOrInColumn, whereLikeAnyColumn } from '#helpers/list_filter_query'
import type { SortSpec } from '#helpers/query_string_parser'

export type IngredientListOptions = {
  page?: number
  perPage?: number
  sort?: SortSpec
  filters?: {
    name?: string | string[]
    unit?: string | string[]
    /** `low`: at or below the minimum; `ok`: above it. Both = no filter. */
    stock?: string | string[]
  }
}

/** How many recipes (items and add-ons) use the ingredient: `$extras.recipe_count`. */
const RECIPE_COUNT = `(select count(*) from item_ingredients r where r.ingredient_id = ingredients.id)
  + (select count(*) from addon_ingredients r where r.ingredient_id = ingredients.id)`

/** Whether the ingredient has any stock movement: `$extras.has_history`. */
const HAS_HISTORY = `exists (select 1 from stock_movements m where m.ingredient_id = ingredients.id)`

export default class IngredientRepository {
  private query(options?: ModelAdapterOptions): ModelQueryBuilderContract<typeof Ingredient> {
    return Ingredient.query(options)
  }

  async paginateInStore(storeId: string, options: IngredientListOptions = {}) {
    const query = this.filtered(storeId, options.filters)
      .select('ingredients.*')
      .select(db.raw(`(${RECIPE_COUNT})::int as recipe_count`))
      .select(db.raw(`(${HAS_HISTORY}) as has_history`))
    for (const { column, direction } of options.sort ?? []) query.orderBy(column, direction)
    return await query.orderBy('name', 'asc').paginate(options.page ?? 1, options.perPage ?? 10)
  }

  /**
   * How many ingredients each filter option would show: the name search and
   * the other filter apply, the filter's own choice doesn't.
   */
  async facetsInStore(storeId: string, filters: IngredientListOptions['filters'] = {}) {
    // One after the other: inside a transaction they share one connection.
    const units = await this.filtered(storeId, filters, 'unit')
      .select('unit')
      .count('* as total')
      .groupBy('unit')
      .pojo<{ unit: string; total: string | number }>()
    const [stock] = await this.filtered(storeId, filters, 'stock')
      .select(
        db.raw('count(*) filter (where stock_quantity <= min_stock) as low'),
        db.raw('count(*) filter (where stock_quantity > min_stock) as ok')
      )
      .pojo<{ low: string | number; ok: string | number }>()
    return {
      unit: Object.fromEntries(units.map((row) => [row.unit, Number(row.total)])),
      stock: { low: Number(stock?.low ?? 0), ok: Number(stock?.ok ?? 0) },
    }
  }

  /** The list's filters on a query; `except` leaves one out (for its counts). */
  private filtered(
    storeId: string,
    filters: IngredientListOptions['filters'] = {},
    except?: 'unit' | 'stock'
  ) {
    const query = this.query().where('store_id', storeId)
    whereLikeAnyColumn(query, 'name', filters.name)
    if (except !== 'unit') whereEqOrInColumn(query, 'unit', filters.unit)
    const stock = new Set([filters.stock ?? []].flat())
    if (except !== 'stock' && stock.has('low') !== stock.has('ok')) {
      query.whereRaw(`stock_quantity ${stock.has('low') ? '<=' : '>'} min_stock`)
    }
    return query
  }

  /** All of the store's ingredients, by name (the assistant's forecast). */
  async allInStore(storeId: string) {
    return await this.query().where('storeId', storeId).orderBy('name')
  }

  /** The store's ingredients at or below their minimum (a minimum set), by name. */
  async lowStockNamesInStore(storeId: string, limit: number) {
    const rows = await this.query()
      .where('storeId', storeId)
      .where('minStock', '>', 0)
      .whereRaw('stock_quantity <= min_stock')
      .orderBy('name')
      .limit(limit)
      .select('name')
    return rows.map((row) => ({ name: row.name }))
  }

  /** Another ingredient of the store with this name, in any case (`exceptId`: the one renamed). */
  async nameTakenInStore(
    storeId: string,
    name: string,
    exceptId?: number,
    trx?: TransactionClientContract
  ) {
    const taken = await this.query({ client: trx })
      .where({ storeId })
      .if(exceptId !== undefined, (query) => query.whereNot('id', exceptId!))
      .whereRaw(...sameText('name', name))
      .first()
    return Boolean(taken)
  }

  /** How many recipes (items and add-ons) use the ingredient. */
  async recipeCount(id: number, trx?: TransactionClientContract) {
    const client = trx ?? db
    const count = async (table: 'item_ingredients' | 'addon_ingredients') => {
      const [row] = await client.from(table).where('ingredient_id', id).count('* as total')
      return Number(row?.total ?? 0)
    }
    // One after the other: inside a transaction they share one connection.
    return (await count('item_ingredients')) + (await count('addon_ingredients'))
  }

  /**
   * Adds to (or takes from, when negative) the stock, atomically in SQL, so
   * concurrent orders never overwrite each other.
   */
  async addStockInStore(
    storeId: string,
    id: number,
    quantity: number,
    trx: TransactionClientContract
  ) {
    const changed: unknown = await trx
      .from('ingredients')
      .where({ id, store_id: storeId })
      .increment('stock_quantity', quantity)
    // Whether the ingredient was there to change (pg answers the row count).
    return Number(Array.isArray(changed) ? changed[0] : changed) > 0
  }

  /**
   * Serializes name checks of one store until the transaction ends: the
   * unique index compares case, so "Massa" and "massa" created at once
   * would both pass `nameTakenInStore` otherwise.
   */
  async lockNamesInStore(storeId: string, trx: TransactionClientContract) {
    await trx.rawQuery('select pg_advisory_xact_lock(hashtext(?))', [`ingredient-names:${storeId}`])
  }

  async findInStore(storeId: string, id: number, trx?: TransactionClientContract) {
    const ingredient = await this.query({ client: trx }).where({ id, storeId }).first()
    if (!ingredient) throw new AppException('Ingrediente não encontrado', 404)
    return ingredient
  }

  /** Those of `ids` that belong to the store (others are left out). */
  async findManyInStore(storeId: string, ids: number[]) {
    if (ids.length === 0) return []
    return await this.query().where('storeId', storeId).whereIn('id', ids)
  }

  /** The store's ingredients by part of their name. */
  async searchInStore(storeId: string, name: string, limit: number) {
    return await this.query()
      .where('storeId', storeId)
      .whereILike('name', containing(name))
      .orderBy('name')
      .limit(limit)
  }

  /**
   * Those of `ids` in the store, locked for the transaction in id order (the
   * order every stock write locks them in: two writers never wait on each
   * other the other way round). Others are left out.
   */
  async lockInStore(storeId: string, ids: number[], trx: TransactionClientContract) {
    if (ids.length === 0) return []
    return await this.query({ client: trx })
      .where('storeId', storeId)
      .whereIn('id', ids)
      .orderBy('id')
      .forUpdate()
  }

  /** `lockInStore`, refusing with 404 when one of `ids` isn't the store's. */
  async lockManyInStore(storeId: string, ids: number[], trx: TransactionClientContract) {
    const rows = await this.lockInStore(storeId, ids, trx)
    if (rows.length !== new Set(ids).size) {
      throw new AppException('Ingrediente não encontrado', 404)
    }
    return new Map(rows.map((row) => [row.id, row]))
  }

  /** Ids of `ids` that belong to the store. */
  async idsInStore(storeId: string, ids: number[], trx?: TransactionClientContract) {
    if (ids.length === 0) return []
    const rows = await this.query({ client: trx })
      .where('store_id', storeId)
      .whereIn('id', ids)
      .select('id')
    return rows.map((row) => row.id)
  }
}
