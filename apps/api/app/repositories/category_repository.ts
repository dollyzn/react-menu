import Category from '#models/category'
import type { ModelAdapterOptions, ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AppException from '#exceptions/app_exception'
import { whereLikeAnyColumn } from '#helpers/list_filter_query'
import { applyOrder } from '#helpers/reorder'
import type {
  CategoryFindOptions,
  CategoryListOptions,
  CategoryPreloadKey,
  CategoryPreloadOption,
} from '#types/category_query'

function resolveCategoryPreloadKeys(
  preload: CategoryPreloadOption | undefined
): CategoryPreloadKey[] {
  if (preload === false) return []
  if (preload === true || preload === undefined) return ['items']
  return preload
}

function applyCategoryPreloads(
  query: ModelQueryBuilderContract<typeof Category>,
  keys: CategoryPreloadKey[]
) {
  for (const key of keys) {
    query.preload(key)
  }
}

export default class CategoryRepository {
  query(options?: ModelAdapterOptions): ModelQueryBuilderContract<typeof Category> {
    return Category.query(options)
  }

  /** The store's categories, a page, with how many items each has (`itemsCount`). */
  async paginateInStore(storeId: string, options: CategoryListOptions = {}) {
    const query = this.query().where('store_id', storeId)
    applyCategoryPreloads(query, resolveCategoryPreloadKeys(options.preload))
    whereLikeAnyColumn(query, 'name', options.filters?.name)
    query.withCount('items', (items) => {
      items.as('itemsCount')
    })
    for (const { column, direction } of options.sort ?? []) query.orderBy(column, direction)
    return await query.orderBy('order', 'asc').paginate(options.page ?? 1, options.perPage ?? 10)
  }

  async findByIdInStore(
    id: number,
    storeId: string,
    options?: CategoryFindOptions,
    trx?: TransactionClientContract
  ) {
    const keys = resolveCategoryPreloadKeys(options?.preload)
    const query = this.query(trx ? { client: trx } : undefined)
      .where('id', id)
      .where('store_id', storeId)
    applyCategoryPreloads(query, keys)
    const category = await query.first()
    if (!category) throw new AppException('Categoria não encontrada', 404)
    return category
  }

  /** Those of `ids` in the store (others are left out). */
  async findManyInStore(storeId: string, ids: number[], trx?: TransactionClientContract) {
    if (ids.length === 0) return []
    return await this.query({ client: trx }).where('store_id', storeId).whereIn('id', ids)
  }

  /** Every category of the store with its items' names and prices (the assistant matches them by name). */
  async allWithItemsInStore(storeId: string) {
    return await this.query()
      .where('store_id', storeId)
      .preload('items', (items) => items.select('id', 'name', 'price', 'category_id'))
      .orderBy('order', 'asc')
  }

  /** The store's categories in menu order; with `trx`, locked until it ends. */
  async allInStore(storeId: string, trx?: TransactionClientContract) {
    const query = this.query({ client: trx }).where('store_id', storeId).orderBy('order', 'asc')
    if (trx) query.forUpdate()
    return await query
  }

  /** Puts the store's categories in the order of `ids` (all of them, once each). */
  async reorderInStore(storeId: string, ids: number[], trx: TransactionClientContract) {
    await applyOrder(this.query().where('store_id', storeId), ids, trx)
  }

  async create(data: Partial<Category>, trx?: TransactionClientContract) {
    return await Category.create(data, trx ? { client: trx } : undefined)
  }

  /** Next position at the end of the store's categories (orders are 1-based). */
  async nextOrderInStore(storeId: string, trx?: TransactionClientContract) {
    const result = await this.query({ client: trx })
      .where('store_id', storeId)
      .max('order as maxOrder')
      .first()
    return Number(result?.$extras.maxOrder ?? 0) + 1
  }
}
