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
