import Addon from '#models/addon'
import type { ModelAdapterOptions, ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AppException from '#exceptions/app_exception'
import { lockForEdit } from '#helpers/row_lock'
import { whereLikeAnyColumn } from '#helpers/list_filter_query'
import type {
  AddonFindOptions,
  AddonListOptions,
  AddonPreloadKey,
  AddonPreloadOption,
} from '#types/addon_query'

function resolveAddonPreloadKeys(preload: AddonPreloadOption | undefined): AddonPreloadKey[] {
  if (preload === false) return []
  if (preload === true || preload === undefined) return ['items']
  return preload
}

function applyAddonPreloads(
  query: ModelQueryBuilderContract<typeof Addon>,
  keys: AddonPreloadKey[]
) {
  for (const key of keys) {
    query.preload(key)
  }
}

export default class AddonRepository {
  query(options?: ModelAdapterOptions): ModelQueryBuilderContract<typeof Addon> {
    return Addon.query(options)
  }

  /** The store's add-ons, a page: filtered by name, sorted by the allowed columns. */
  async paginateInStore(storeId: string, options: AddonListOptions = {}) {
    const query = this.query().where('store_id', storeId)
    applyAddonPreloads(query, resolveAddonPreloadKeys(options.preload))
    whereLikeAnyColumn(query, 'name', options.filters?.name)
    for (const { column, direction } of options.sort ?? []) query.orderBy(column, direction)
    return await query
      .orderBy('created_at', 'desc')
      .paginate(options.page ?? 1, options.perPage ?? 10)
  }

  async findByIdInStore(
    id: string,
    storeId: string,
    options?: AddonFindOptions,
    trx?: TransactionClientContract
  ) {
    const keys = resolveAddonPreloadKeys(options?.preload)
    const query = this.query(trx ? { client: trx } : undefined)
      .where('id', id)
      .where('store_id', storeId)
    applyAddonPreloads(query, keys)
    const addon = await query.first()
    if (!addon) throw new AppException('Complemento não encontrado', 404)
    return addon
  }

  /** The add-ons of one of the store's items. */
  async findByItemIdInStore(itemId: string, storeId: string, options?: AddonFindOptions) {
    const keys = resolveAddonPreloadKeys(options?.preload ?? false)
    const query = this.query()
      .where('store_id', storeId)
      .whereHas('items', (q) => {
        q.where('items.id', itemId).whereHas('category', (cq) => {
          cq.where('store_id', storeId)
        })
      })
    applyAddonPreloads(query, keys)
    return await query.orderBy('created_at', 'desc')
  }

  /** Those of `ids` in the store (others are left out). */
  async findManyInStore(storeId: string, ids: string[], trx?: TransactionClientContract) {
    if (ids.length === 0) return []
    return await this.query({ client: trx }).where('store_id', storeId).whereIn('id', ids)
  }

  /** Ids of `ids` that belong to the store. */
  async idsInStore(storeId: string, ids: string[], trx?: TransactionClientContract) {
    const rows = await this.findManyInStore(storeId, ids, trx)
    return rows.map((addon) => addon.id)
  }

  /** Those of `ids` in the store, locked for the transaction (a bulk edit). */
  async lockManyInStore(storeId: string, ids: string[], trx: TransactionClientContract) {
    return await lockForEdit(
      this.query({ client: trx }).where('store_id', storeId).whereIn('id', ids).orderBy('id')
    )
  }

  /** The store's add-ons by name (up to `limit`, when given). */
  async allInStore(
    storeId: string,
    options: { limit?: number } = {},
    trx?: TransactionClientContract
  ) {
    const query = this.query({ client: trx }).where('store_id', storeId).orderBy('name')
    if (options.limit) query.limit(options.limit)
    return await query
  }

  /** Every add-on of the store with its recipe (`ingredients`). */
  async allWithRecipeInStore(storeId: string) {
    return await this.query().where('store_id', storeId).preload('ingredients')
  }

  /** Those of `ids` with their recipe; with `trx`, locked in id order until it ends. */
  async findManyWithRecipeInStore(storeId: string, ids: string[], trx?: TransactionClientContract) {
    if (ids.length === 0) return []
    const query = this.query({ client: trx })
      .where('store_id', storeId)
      .whereIn('id', ids)
      .orderBy('id')
    if (trx) lockForEdit(query)
    return await query.preload('ingredients')
  }

  async create(data: Partial<Addon>, trx?: TransactionClientContract) {
    return await Addon.create(data, trx ? { client: trx } : undefined)
  }
}
