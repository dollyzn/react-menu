import Store from '#models/store'
import type { ModelAdapterOptions, ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AppException from '#exceptions/app_exception'
import StoreStatus from '#enums/store_status'
import { whereEqOrInColumn, whereLikeAnyColumn } from '#helpers/list_filter_query'
import type {
  StoreFindOptions,
  StoreListOptions,
  StorePreloadKey,
  StorePreloadOption,
} from '#types/store_query'

function resolveStorePreloadKeys(preload: StorePreloadOption | undefined): StorePreloadKey[] {
  if (preload === false) return []
  if (preload === true || preload === undefined) return ['categories', 'addons']
  return preload
}

function applyStorePreloads(
  query: ModelQueryBuilderContract<typeof Store>,
  keys: StorePreloadKey[]
) {
  for (const key of keys) {
    query.preload(key)
  }
}

export default class StoreRepository {
  query(options?: ModelAdapterOptions): ModelQueryBuilderContract<typeof Store> {
    return Store.query(options)
  }

  private baseListQuery(options?: StoreListOptions) {
    const { filters, preload } = options ?? {}
    const { name, status } = filters ?? {}
    const keys = resolveStorePreloadKeys(preload)
    const query = this.query()
    applyStorePreloads(query, keys)

    whereLikeAnyColumn(query, 'name', name)
    whereEqOrInColumn(query, 'status', status)

    return query.orderBy('created_at', 'desc')
  }

  async paginate(options?: StoreListOptions) {
    const page = options?.page ?? 1
    const perPage = options?.perPage ?? 10
    return await this.baseListQuery(options).paginate(page, perPage)
  }

  async findById(id: string, options?: StoreFindOptions) {
    const keys = resolveStorePreloadKeys(options?.preload)
    const query = this.query().where('id', id)
    applyStorePreloads(query, keys)
    const store = await query.first()
    if (!store) throw new AppException('Loja não encontrada', 404)
    return store
  }

  async requireById(id: string, trx?: TransactionClientContract) {
    const query = this.query({ client: trx }).where('id', id)
    const store = await query.first()
    if (!store) throw new AppException('Loja não encontrada', 404)
    return store
  }

  /** Serializes the writers of something of this store until the transaction ends. */
  async lock(id: string, trx: TransactionClientContract) {
    await trx.from('stores').where('id', id).forUpdate().select('id')
  }

  async create(data: Partial<Store>, trx?: TransactionClientContract) {
    return await Store.create(data, trx ? { client: trx } : undefined)
  }

  async update(id: string, data: Partial<Store>, trx?: TransactionClientContract) {
    const store = await this.requireById(id, trx)
    store.merge(data)
    await store.save()
    return store
  }

  async delete(id: string, trx?: TransactionClientContract) {
    const store = await this.requireById(id, trx)
    await store.delete()
  }

  /** Several stores by id, by id (missing ones are left out). */
  async findMany(ids: string[]) {
    if (ids.length === 0) return new Map<string, Store>()
    const stores = await this.query().whereIn('id', [...new Set(ids)])
    return new Map(stores.map((store) => [store.id, store]))
  }

  async all(options?: StoreFindOptions) {
    const keys = resolveStorePreloadKeys(options?.preload)
    const query = this.query()
    applyStorePreloads(query, keys)
    return await query
  }

  /** Menus a search engine may list (sitemap): every store not under maintenance. */
  async listPublic() {
    return await this.query()
      .whereNot('status', StoreStatus.MAINTENANCE)
      .orderBy('isDefault', 'desc')
      .orderBy('name', 'asc')
  }

  /** A store by its menu's slug (404 when none). */
  async findBySlug(slug: string) {
    const store = await this.query().where('slug', slug).first()
    if (!store) throw new AppException('Loja não encontrada', 404)
    return store
  }

  /**
   * A store with its whole menu loaded, in menu order: by slug, the default
   * store when slug is null, or by id. 404 when none.
   */
  async findWithMenu(where: { slug: string | null } | { id: string }) {
    const query = this.query()
    if ('id' in where) query.where('id', where.id)
    else if (where.slug) query.where('slug', where.slug)
    else query.where('isDefault', true)
    const store = await query
      .preload('categories', (categories) =>
        categories.orderBy('order', 'asc').preload('items', (items) =>
          items
            .orderBy('order', 'asc')
            .preload('addons', (addons) => addons.orderBy('name', 'asc'))
            .preload('optionGroups', (groups) =>
              groups
                .orderBy('item_option_groups.order', 'asc')
                .preload('options', (opts) => opts.orderBy('option_group_addons.order', 'asc'))
            )
        )
      )
      .first()
    if (!store) throw new AppException('Cardápio não encontrado', 404)
    return store
  }
}
