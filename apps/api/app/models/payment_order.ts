import { BaseModel, belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { decimal } from '#helpers/columns'
import Order from '#models/order'

/** An order's part of a card machine charge for several orders (ADR 0031). */
export default class PaymentOrder extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare paymentId: string

  @column()
  declare orderId: string

  /** What the order owed when the charge was sent. */
  @column(decimal)
  declare amount: number

  @belongsTo(() => Order)
  declare order: BelongsTo<typeof Order>
}
