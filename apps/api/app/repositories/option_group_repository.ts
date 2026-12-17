import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AppException from '#exceptions/app_exception'
import OptionGroup from '#models/option_group'
import { containing } from '#helpers/like'
import type { SortSpec } from '#helpers/query_string_parser'

export type OptionGroupListOptions = {
  page?: number
  perPage?: number
  sort?: SortSpec
  filters?: { name?: string | string[] }
}

/** A store's choice groups, always read through the store. */
export default class OptionGroupRepository {
  /** A page, with how many items use each group (`itemsCount`); by name unless sorted. */
  async paginateInStore(storeId: string, options: OptionGroupListOptions = {}) {
    const name = [options.filters?.name].flat()[0]?.trim()
    const sort = options.sort?.length
      ? options.sort
      : [{ column: 'name', direction: 'asc' as const }]
    const query = OptionGroup.query()
      .where('storeId', storeId)
      .if(name, (byName) => byName.whereILike('name', containing(name!)))
      .preload('options', (opts) => opts.orderBy('option_group_addons.order', 'asc'))
      .withCount('items')
    for (const { column, direction } of sort) query.orderBy(column, direction)
    return await query.paginate(options.page ?? 1, options.perPage ?? 20)
  }

  /** One of the store's groups with its options in order (404 otherwise). */
  async findInStore(storeId: string, id: string, trx?: TransactionClientContract) {
    const group = await OptionGroup.query({ client: trx })
      .where({ id, storeId })
      .preload('options', (options) => options.orderBy('option_group_addons.order', 'asc'))
      .first()
    if (!group) throw new AppException('Grupo de escolha não encontrado.', 404)
    return group
  }

  /** `findInStore`, locked for the transaction: whoever edits the group next waits for it. */
  async lockInStore(storeId: string, id: string, trx: TransactionClientContract) {
    const group = await OptionGroup.query({ client: trx })
      .where({ id, storeId })
      .forUpdate()
      .preload('options', (options) => options.orderBy('option_group_addons.order', 'asc'))
      .first()
    if (!group) throw new AppException('Grupo de escolha não encontrado.', 404)
    return group
  }

  /** Those of `ids` in the store, with their options in order (others are left out). */
  async findManyInStore(storeId: string, ids: string[]) {
    if (ids.length === 0) return []
    return await OptionGroup.query()
      .where('storeId', storeId)
      .whereIn('id', ids)
      .preload('options', (options) => options.orderBy('option_group_addons.order', 'asc'))
  }

  /** The store's groups by name (or part of it), with their options in order. */
  async searchInStore(storeId: string, name: string | undefined, limit: number) {
    return await OptionGroup.query()
      .where('storeId', storeId)
      .if(name, (query) => query.whereILike('name', containing(name!)))
      .preload('options', (options) => options.orderBy('option_group_addons.order', 'asc'))
      .orderBy('name')
      .limit(limit)
  }

  /** The names of the store's items that offer each group, by group id. */
  async itemNamesInStore(storeId: string, groupIds: string[]) {
    const names = new Map<string, string[]>(groupIds.map((id) => [id, []]))
    if (groupIds.length === 0) return names
    const rows = await db
      .from('item_option_groups')
      .join('option_groups', 'option_groups.id', 'item_option_groups.option_group_id')
      .join('items', 'items.id', 'item_option_groups.item_id')
      .where('option_groups.store_id', storeId)
      .whereIn('option_groups.id', groupIds)
      .orderBy('items.name')
      .select('option_groups.id as group_id', 'items.name')
    for (const row of rows) names.get(row.group_id)!.push(row.name)
    return names
  }

  /** Ids of `ids` that are the store's groups. */
  async idsInStore(storeId: string, ids: string[], trx?: TransactionClientContract) {
    if (ids.length === 0) return []
    const rows = await OptionGroup.query({ client: trx })
      .where('storeId', storeId)
      .whereIn('id', ids)
      .select('id')
    return rows.map((row) => row.id)
  }
}
