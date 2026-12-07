import Item from '#models/item'
import type { ModelAdapterOptions, ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AppException from '#exceptions/app_exception'
import { whereLikeAnyColumn } from '#helpers/list_filter_query'
import { applyOrder } from '#helpers/reorder'
import type {
  ItemFindOptions,
  ItemListOptions,
  ItemPreloadKey,
  ItemPreloadOption,
} from '#types/item_query'

function resolveItemPreloadKeys(preload: ItemPreloadOption | undefined): ItemPreloadKey[] {
  if (preload === false) return []
  if (preload === true || preload === undefined) return ['addons', 'category', 'optionGroups']
  return preload
}

function applyItemPreloads(query: ModelQueryBuilderContract<typeof Item>, keys: ItemPreloadKey[]) {
  for (const key of keys) {
    if (key === 'optionGroups') {
      query.preload('optionGroups', (groups) => groups.orderBy('item_option_groups.order', 'asc'))
    } else {
      query.preload(key)
    }
  }
}

export default class ItemRepository {
  query(options?: ModelAdapterOptions): ModelQueryBuilderContract<typeof Item> {
    return Item.query(options)
  }

  /** Items belong to a store through their category. */
  private inStore(storeId: string, trx?: TransactionClientContract) {
    return this.query({ client: trx }).whereHas('category', (category) => {
      category.where('store_id', storeId)
    })
  }

  async findByIdInStore(
    id: string,
    storeId: string,
    options?: ItemFindOptions,
    trx?: TransactionClientContract
  ) {
    const keys = resolveItemPreloadKeys(options?.preload)
    const query = this.inStore(storeId, trx).where('id', id)
    applyItemPreloads(query, keys)
    const item = await query.first()
    if (!item) throw new AppException('Item não encontrado', 404)
    return item
  }

  async findByCategoryInStore(storeId: string, categoryId: number, options?: ItemFindOptions) {
    const keys =
      options?.preload === undefined
        ? (['addons'] as ItemPreloadKey[])
        : resolveItemPreloadKeys(options.preload)
    const query = this.inStore(storeId).where('category_id', categoryId)
    applyItemPreloads(query, keys)
    return await query.orderBy('order', 'asc')
  }

  async paginateInStore(storeId: string, options?: ItemListOptions) {
    const page = options?.page ?? 1
    const perPage = options?.perPage ?? 10
    // The groups too: the panel's "Editar item" opens with them (without,
    // saving it would send no groups and detach them all).
    const keys =
      options?.preload === undefined
        ? (['category', 'optionGroups'] as ItemPreloadKey[])
        : resolveItemPreloadKeys(options.preload)
    const query = this.filteredInStore(storeId, options?.filters)
    applyItemPreloads(query, keys)
    query.withCount('addons', (q) => {
      q.as('addonsCount')
    })

    for (const { column, direction } of options?.sort ?? []) query.orderBy(column, direction)
    return await query.orderBy('created_at', 'desc').paginate(page, perPage)
  }

  /**
   * How many items each category filter option would show (by category name,
   * as the filter takes it): the list's other filters apply, the category
   * choice doesn't.
   */
  async categoryFacetInStore(storeId: string, filters: ItemListOptions['filters'] = {}) {
    const rows = await this.filteredInStore(storeId, filters, 'categoryName')
      .join('categories', 'categories.id', 'items.category_id')
      .select('categories.name as category')
      .count('* as total')
      .groupBy('categories.name')
      .pojo<{ category: string; total: string | number }>()
    return Object.fromEntries(rows.map((row) => [row.category, Number(row.total)]))
  }

  /** The store's items with the list's filters; `except` leaves one out (for its counts). */
  private filteredInStore(
    storeId: string,
    filters: ItemListOptions['filters'] = {},
    except?: 'categoryName'
  ) {
    const { categoryId, name, categoryName } = filters ?? {}
    const query = this.inStore(storeId)

    if (categoryId !== undefined) {
      const ids = Array.isArray(categoryId) ? categoryId : [categoryId]
      if (ids.length === 1) {
        query.where('category_id', ids[0]!)
      } else if (ids.length > 1) {
        query.whereIn('category_id', ids)
      }
    }

    whereLikeAnyColumn(query, 'items.name', name)

    if (except !== 'categoryName' && categoryName !== undefined) {
      const names = Array.isArray(categoryName) ? categoryName : [categoryName]
      if (names.length > 0) {
        query.whereHas('category', (cq) => {
          cq.where('store_id', storeId).whereIn('name', names)
        })
      }
    }
    return query
  }

  async create(data: Partial<Item>, trx?: TransactionClientContract) {
    return await Item.create(data, trx ? { client: trx } : undefined)
  }

  /** Those of `ids` in the store (others are left out). */
  async findManyInStore(storeId: string, ids: string[], trx?: TransactionClientContract) {
    if (ids.length === 0) return []
    return await this.inStore(storeId, trx).whereIn('id', ids)
  }

  /** Those of `ids` in the store, locked for the transaction (a bulk edit). */
  async lockManyInStore(storeId: string, ids: string[], trx: TransactionClientContract) {
    return await this.inStore(storeId, trx).whereIn('id', ids).forUpdate()
  }

  /** Puts a category's items in the order of `ids` (all of them, once each). */
  async reorderInCategory(categoryId: number, ids: string[], trx: TransactionClientContract) {
    await applyOrder(this.query().where('category_id', categoryId), ids, trx)
  }

  /** Next position at the end of a category (orders are 1-based). */
  async nextOrderInCategory(categoryId: number, trx?: TransactionClientContract) {
    const result = await this.query({ client: trx })
      .where('category_id', categoryId)
      .max('order as maxOrder')
      .first()

    return Number(result?.$extras.maxOrder ?? 0) + 1
  }
}
