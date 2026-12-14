import type { DateTime } from 'luxon'
import { BaseModel, column, manyToMany } from '@adonisjs/lucid/orm'
import type { ManyToMany } from '@adonisjs/lucid/types/relations'
import type DiscountType from '#enums/discount_type'
import { decimal } from '#helpers/columns'
import { businessDate } from '#models/promotion'
import Category from '#models/category'
import Item from '#models/item'
import type { CouponRule } from '#discounts/coupons'

/**
 * A code that takes money off an order (ADR 0029), typed at checkout or at
 * the POS. Its uses are the orders that kept it (`orders.coupon_id`), not
 * cancelled ones.
 */
export default class Coupon extends BaseModel {
  @column({ isPrimary: true })
  declare id: string

  @column({ serializeAs: null })
  declare storeId: string

  /** In capitals (`normalizeCode`). */
  @column()
  declare code: string

  /** For the staff ("Influenciadora Ana", "Volta às aulas"); the checkout shows it too. */
  @column()
  declare description: string | null

  @column()
  declare discountType: DiscountType

  @column(decimal)
  declare value: number

  /** Percent coupons: the most it takes off. */
  @column(decimal)
  declare maxDiscount: number | null

  @column(decimal)
  declare minSubtotal: number | null

  @column(businessDate)
  declare startsOn: string | null

  @column(businessDate)
  declare endsOn: string | null

  @column()
  declare usageLimit: number | null

  @column()
  declare perCustomerLimit: number | null

  @column()
  declare firstOrderOnly: boolean

  /** Only the items and categories linked (none left: it covers nothing). */
  @column()
  declare scoped: boolean

  @column.dateTime()
  declare pausedAt: DateTime | null

  @column({ serializeAs: null })
  declare createdById: string | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  /** Only these items (with `categories`; both empty: the whole order). */
  @manyToMany(() => Item, {
    pivotTable: 'coupon_items',
    pivotForeignKey: 'coupon_id',
    pivotRelatedForeignKey: 'item_id',
    serializeAs: null,
  })
  declare items: ManyToMany<typeof Item>

  @manyToMany(() => Category, {
    pivotTable: 'coupon_categories',
    pivotForeignKey: 'coupon_id',
    pivotRelatedForeignKey: 'category_id',
    serializeAs: null,
  })
  declare categories: ManyToMany<typeof Category>

  /** What the pure rules read (needs `items` and `categories` loaded: never read as "the whole order" by mistake). */
  toRule(): CouponRule {
    if (!this.items || !this.categories) {
      throw new Error('Coupon.toRule needs items and categories preloaded')
    }
    return {
      code: this.code,
      discountType: this.discountType,
      value: this.value,
      maxDiscount: this.maxDiscount,
      minSubtotal: this.minSubtotal,
      startsOn: this.startsOn,
      endsOn: this.endsOn,
      usageLimit: this.usageLimit,
      perCustomerLimit: this.perCustomerLimit,
      firstOrderOnly: this.firstOrderOnly,
      pausedAt: this.pausedAt,
      scoped: this.scoped,
      itemIds: this.items.map((item) => item.id),
      categoryIds: this.categories.map((category) => category.id),
    }
  }
}
