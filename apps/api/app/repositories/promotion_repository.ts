import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import AppException from '#exceptions/app_exception'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { containing } from '#helpers/like'
import Promotion from '#models/promotion'
import { discountStatusSql, statusesOf } from '#repositories/discount_status'
import type { DiscountListOptions } from '#types/discount_query'

const withTargets = (query: ModelQueryBuilderContract<typeof Promotion>) =>
  query
    .preload('items', (items) => items.select('id', 'name', 'category_id', 'price'))
    .preload('categories', (categories) => categories.select('id', 'name'))

/** A store's promotions (ADR 0029): always through the store. */
export default class PromotionRepository {
  /** A page of the store's promotions, searched by name and filtered by status. */
  async paginateInStore(storeId: string, options: DiscountListOptions = {}) {
    const query = withTargets(this.filtered(storeId, options))
    for (const { column, direction } of options.sort ?? []) query.orderBy(column, direction)
    return await query
      .orderBy('created_at', 'desc')
      .paginate(options.page ?? 1, options.perPage ?? 20)
  }

  /** How many promotions each status would show, the other filters applied. */
  async statusCountsInStore(storeId: string, options: DiscountListOptions = {}) {
    const status = discountStatusSql('promotions')
    const rows = await this.filtered(storeId, options, 'status')
      .select(db.raw(`${status.sql} as status`, status.bindings))
      .count('* as total')
      .groupByRaw('1')
    return Object.fromEntries(rows.map((row) => [row.$extras.status, Number(row.$extras.total)]))
  }

  async findByIdInStore(storeId: string, id: string, trx?: TransactionClientContract) {
    const promotion = await withTargets(
      Promotion.query({ client: trx }).where({ id, storeId })
    ).first()
    if (!promotion) throw new AppException('Promoção não encontrada', 404)
    return promotion
  }

  /**
   * Promotions that may run (not paused, not over): the pure rules pick the
   * ones running now. One that ended yesterday may still be in its hours
   * past midnight.
   */
  async liveInStore(storeId: string, trx?: TransactionClientContract) {
    const yesterday = DateTime.now().setZone(BUSINESS_TIMEZONE).minus({ days: 1 }).toISODate()!
    return await Promotion.query({ client: trx })
      .where('store_id', storeId)
      .whereNull('paused_at')
      .where((query) => query.whereNull('ends_on').orWhere('ends_on', '>=', yesterday))
      .preload('items', (items) => items.select('id'))
      .preload('categories', (categories) => categories.select('id'))
      .orderBy('created_at', 'asc')
  }

  /**
   * Every store's promotions that may start or stop (the scheduler's
   * `menu.changed` hint): only their rule, never read for one store's screen.
   */
  async liveAcrossStores() {
    const yesterday = DateTime.now().setZone(BUSINESS_TIMEZONE).minus({ days: 1 }).toISODate()!
    return await Promotion.query()
      .whereNull('paused_at')
      .where((query) => query.whereNull('ends_on').orWhere('ends_on', '>=', yesterday))
      .preload('items', (items) => items.select('id'))
      .preload('categories', (categories) => categories.select('id'))
  }

  private filtered(storeId: string, options: DiscountListOptions, except?: 'status') {
    const search = [options.filters?.search ?? []].flat()[0]?.trim()
    const statuses = statusesOf(options.filters?.status)
    const status = discountStatusSql('promotions')
    return Promotion.query()
      .where('store_id', storeId)
      .if(search, (query) => query.whereILike('name', containing(search!)))
      .if(except !== 'status' && statuses.length > 0, (query) =>
        query.whereRaw(`(${status.sql}) in (${statuses.map(() => '?').join(', ')})`, [
          ...status.bindings,
          ...statuses,
        ])
      )
  }
}
