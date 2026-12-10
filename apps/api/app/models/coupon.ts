import type { DateTime } from 'luxon'
import { BaseModel, column } from '@adonisjs/lucid/orm'
import type DiscountType from '#enums/discount_type'
import { decimal } from '#helpers/columns'
import { businessDate } from '#models/promotion'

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

  @column.dateTime()
  declare pausedAt: DateTime | null

  @column({ serializeAs: null })
  declare createdById: string | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
