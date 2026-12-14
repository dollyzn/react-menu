import type { DateTime } from 'luxon'
import { BaseModel, column, manyToMany } from '@adonisjs/lucid/orm'
import type { ManyToMany } from '@adonisjs/lucid/types/relations'
import type DiscountType from '#enums/discount_type'
import type PromotionKind from '#enums/promotion_kind'
import { decimal } from '#helpers/columns'
import Category from '#models/category'
import Item from '#models/item'
import type { PromotionRule } from '#discounts/promotions'

/** A date column read and written as a business date ("YYYY-MM-DD"). */
export const businessDate = {
  consume: (value: Date | string | null) =>
    value === null
      ? null
      : typeof value === 'string'
        ? value.slice(0, 10)
        : // pg reads a `date` as local midnight: its parts are the date.
          `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`,
}

/**
 * A price off some items or categories that the menu applies by itself
 * (ADR 0029), or "Leve N, pague M" on them: on some days, hours and dates;
 * promotions never add up on the same unit.
 */
export default class Promotion extends BaseModel {
  @column({ isPrimary: true })
  declare id: string

  @column({ serializeAs: null })
  declare storeId: string

  @column()
  declare name: string

  /** A price off each unit, or "Leve N, pague M" (`bundle`). */
  @column()
  declare kind: PromotionKind

  @column()
  declare discountType: DiscountType

  /** Percent (20 = 20%) or R$ off each unit. */
  @column(decimal)
  declare value: number

  /** Bundles: leve `buyQuantity`, pague `payQuantity` (null on price promotions). */
  @column()
  declare buyQuantity: number | null

  @column()
  declare payQuantity: number | null

  /** 0 = Sunday … 6 = Saturday; null: every day. */
  @column({ prepare: (value: number[] | null) => (value ? JSON.stringify(value) : null) })
  declare weekdays: number[] | null

  /** "HH:mm", end excluded; both null: all day. */
  @column()
  declare startTime: string | null

  @column()
  declare endTime: string | null

  /** Business dates, both included. */
  @column(businessDate)
  declare startsOn: string | null

  @column(businessDate)
  declare endsOn: string | null

  @column.dateTime()
  declare pausedAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @manyToMany(() => Item, {
    pivotTable: 'promotion_items',
    pivotForeignKey: 'promotion_id',
    pivotRelatedForeignKey: 'item_id',
    serializeAs: null,
  })
  declare items: ManyToMany<typeof Item>

  @manyToMany(() => Category, {
    pivotTable: 'promotion_categories',
    pivotForeignKey: 'promotion_id',
    pivotRelatedForeignKey: 'category_id',
    serializeAs: null,
  })
  declare categories: ManyToMany<typeof Category>

  /** What the pure rules read (needs `items` and `categories` loaded). */
  toRule(): PromotionRule {
    return {
      id: this.id,
      name: this.name,
      kind: this.kind,
      discountType: this.discountType,
      value: this.value,
      buyQuantity: this.buyQuantity,
      payQuantity: this.payQuantity,
      weekdays: this.weekdays,
      startTime: this.startTime,
      endTime: this.endTime,
      startsOn: this.startsOn,
      endsOn: this.endsOn,
      pausedAt: this.pausedAt,
      itemIds: this.items.map((item) => item.id),
      categoryIds: this.categories.map((category) => category.id),
    }
  }
}
