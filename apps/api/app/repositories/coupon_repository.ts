import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import AppException from '#exceptions/app_exception'
import OrderStatus from '#enums/order_status'
import { containing } from '#helpers/like'
import { moneyOf } from '#helpers/money'
import { phoneVariants } from '#helpers/phone'
import Coupon from '#models/coupon'
import { discountStatusSql, statusesOf } from '#repositories/discount_status'
import type { DiscountListOptions } from '#types/discount_query'

/** Orders that count as a use: any not cancelled (an unpaid online order holds it until it expires). */
const USES = `from orders o where o.coupon_id = coupons.id and o.status <> '${OrderStatus.CANCELLED}'`

/** The items and categories a coupon covers (as the panel lists them, and the rules read them). */
const withScope = (query: ModelQueryBuilderContract<typeof Coupon>) =>
  query
    .preload('items', (items) => items.select('id', 'name', 'category_id', 'price'))
    .preload('categories', (categories) => categories.select('id', 'name'))

/** A store's coupons (ADR 0029): always through the store. */
export default class CouponRepository {
  /** A page of the store's coupons with their uses and what they took off (`$extras`). */
  async paginateInStore(storeId: string, options: DiscountListOptions = {}) {
    const query = withScope(this.filtered(storeId, options))
      .select('coupons.*')
      .select(db.raw(`(select count(*) ${USES}) as uses`))
      .select(db.raw(`(select coalesce(sum(o.coupon_discount), 0) ${USES}) as discount_total`))
    for (const { column, direction } of options.sort ?? []) {
      query.orderByRaw(`${column} ${direction} nulls last`)
    }
    return await query
      .orderBy('created_at', 'desc')
      .paginate(options.page ?? 1, options.perPage ?? 20)
  }

  async statusCountsInStore(storeId: string, options: DiscountListOptions = {}) {
    const status = discountStatusSql('coupons')
    const rows = await this.filtered(storeId, options, 'status')
      .select(db.raw(`${status.sql} as status`, status.bindings))
      .count('* as total')
      .groupByRaw('1')
    return Object.fromEntries(rows.map((row) => [row.$extras.status, Number(row.$extras.total)]))
  }

  async findByIdInStore(storeId: string, id: string, trx?: TransactionClientContract) {
    const coupon = await withScope(Coupon.query({ client: trx }))
      .where({ id, storeId })
      .first()
    if (!coupon) throw new AppException('Cupom não encontrado', 404)
    return coupon
  }

  /** By its code as typed (already normalized), or null. */
  async findByCodeInStore(storeId: string, code: string, trx?: TransactionClientContract) {
    return await withScope(Coupon.query({ client: trx }))
      .where({ storeId, code })
      .first()
  }

  async codeTakenInStore(storeId: string, code: string, exceptId?: string) {
    const row = await Coupon.query()
      .where({ storeId, code })
      .if(exceptId, (query) => query.whereNot('id', exceptId!))
      .first()
    return Boolean(row)
  }

  /** Orders not cancelled that used it, and what it took off them. */
  async usageOf(couponId: string, trx?: TransactionClientContract) {
    const row = await (trx ?? db)
      .from('orders')
      .where('coupon_id', couponId)
      .whereNot('status', OrderStatus.CANCELLED)
      .count('* as uses')
      .sum('coupon_discount as discount')
      .first()
    return { uses: Number(row?.uses ?? 0), discountTotal: moneyOf(row?.discount) }
  }

  /**
   * What the per-customer checks need for a phone: its uses of the coupon
   * and its orders at the store (both spellings of a mobile; cancelled
   * orders don't count).
   */
  async customerUsageInStore(
    storeId: string,
    couponId: string,
    phone: string,
    trx?: TransactionClientContract
  ) {
    const query = (trx ?? db)
      .from('orders')
      .where('store_id', storeId)
      .whereIn('customer_phone', phoneVariants(phone))
      .whereNot('status', OrderStatus.CANCELLED)
    const row = await query
      .select(db.raw('count(*) as orders'))
      .select(db.raw('count(*) filter (where coupon_id = ?) as uses', [couponId]))
      .first()
    return { customerOrders: Number(row?.orders ?? 0), customerUses: Number(row?.uses ?? 0) }
  }

  private filtered(storeId: string, options: DiscountListOptions, except?: 'status') {
    const search = [options.filters?.search ?? []].flat()[0]?.trim()
    const statuses = statusesOf(options.filters?.status)
    const status = discountStatusSql('coupons')
    return Coupon.query()
      .where('coupons.store_id', storeId)
      .if(search, (query) =>
        query.where((inner) =>
          inner
            .whereILike('code', containing(search!))
            .orWhereILike('description', containing(search!))
        )
      )
      .if(except !== 'status' && statuses.length > 0, (query) =>
        query.whereRaw(`(${status.sql}) in (${statuses.map(() => '?').join(', ')})`, [
          ...status.bindings,
          ...statuses,
        ])
      )
  }
}
