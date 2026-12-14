import type { DateTime } from 'luxon'
import { BaseModel, belongsTo, column, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import { decimal } from '#helpers/columns'
import Item from '#models/item'
import Order from '#models/order'
import OrderItemAddon from '#models/order_item_addon'

/** A line of an order; name and prices are snapshots taken at checkout. */
export default class OrderItem extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare orderId: string

  @column()
  declare itemId: string | null

  @column()
  declare name: string

  /**
   * The name on the staff screens (kitchen, board) when a choice renames the
   * item ("Pastel de Frango com Catupiry"); null = `name`. See
   * OptionGroup.replacesInName.
   */
  @column()
  declare displayName: string | null

  /** Added while the order waited in the queue (null: placed with it). */
  @column.dateTime()
  declare addedAt: DateTime | null

  @column()
  declare addedById: string | null

  /** Idempotency-Key of the request that added it (a retry finds it). */
  @column({ serializeAs: null })
  declare additionKey: string | null

  /** The item's price as sold (a promotion applied). */
  @column(decimal)
  declare unitPrice: number

  /** The item's price before the promotion (null: none applied). ADR 0029. */
  @column(decimal)
  declare listUnitPrice: number | null

  @column({ serializeAs: null })
  declare promotionId: string | null

  /** The promotion's name when it was sold ("Terça do pastel"). */
  @column()
  declare promotionName: string | null

  /** What "Leve N, pague M" took off the line (the free units; `total` is net of it). */
  @column(decimal)
  declare promotionDiscount: number

  @column()
  declare quantity: number

  /** Units the kitchen has finished (0..quantity). */
  @column()
  declare preparedQuantity: number

  @column()
  declare requiresPreparation: boolean

  @column()
  declare notes: string | null

  /** (unit price + add-ons) × quantity − `discount`: what the line sold for. */
  @column(decimal)
  declare total: number

  /** Taken off this line by hand at the POS (ADR 0029). */
  @column(decimal)
  declare discount: number

  @column()
  declare discountReason: string | null

  @belongsTo(() => Order)
  declare order: BelongsTo<typeof Order>

  @belongsTo(() => Item)
  declare item: BelongsTo<typeof Item>

  @hasMany(() => OrderItemAddon)
  declare addons: HasMany<typeof OrderItemAddon>
}
