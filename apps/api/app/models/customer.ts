import { DateTime } from 'luxon'
import { BaseModel, belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Store from '#models/store'

/** A menu customer of one store, identified by phone (no password). */
export default class Customer extends BaseModel {
  @column({ isPrimary: true })
  declare id: string

  @column()
  declare storeId: string

  @column()
  declare name: string

  /** Digits only, with country code. */
  @column()
  declare phone: string

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @belongsTo(() => Store)
  declare store: BelongsTo<typeof Store>

  /**
   * The store's customer of this phone, for an order. Staff (`rename`) may
   * correct the name; an online order only names a new customer, since
   * anyone can type someone else's phone.
   */
  static async forOrder(
    storeId: string,
    phone: string,
    name: string,
    { rename, client }: { rename: boolean; client?: TransactionClientContract }
  ) {
    return rename
      ? await Customer.updateOrCreate({ storeId, phone }, { name }, { client })
      : await Customer.firstOrCreate({ storeId, phone }, { name }, { client })
  }
}
