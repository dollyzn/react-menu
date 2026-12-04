import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { DateTime } from 'luxon'

/**
 * A kitchen tap ("Fiz 1", "Fiz todos") and how many pastries it marked
 * done: the kitchen's pace is learned from them (ADR 0026).
 */
export default class KitchenEvent extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare storeId: string

  @column()
  declare units: number

  @column.dateTime()
  declare createdAt: DateTime
}
