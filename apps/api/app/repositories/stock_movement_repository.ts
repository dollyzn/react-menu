import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import StockMovementType from '#enums/stock_movement_type'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import StockMovement from '#models/stock_movement'

/** The stock's history (`stock_movements`): always through the store. */
export default class StockMovementRepository {
  async record(
    movement: Pick<
      StockMovement,
      'storeId' | 'ingredientId' | 'type' | 'quantity' | 'orderId' | 'userId' | 'note'
    >,
    trx: TransactionClientContract
  ) {
    return await StockMovement.create(movement, { client: trx })
  }

  /** Whether the ingredient has any history (its quantities are in its unit). */
  async anyInStore(storeId: string, ingredientId: number, trx?: TransactionClientContract) {
    const row = await (trx ?? db)
      .from('stock_movements')
      .where({ store_id: storeId, ingredient_id: ingredientId })
      .select(db.raw('1'))
      .first()
    return Boolean(row)
  }

  /** The ingredient's latest movements, with the order's number and who recorded it. */
  async recentInStore(storeId: string, ingredientId: number, limit = 50) {
    return await StockMovement.query()
      .where({ storeId, ingredientId })
      .preload('order', (order) => order.select('id', 'number'))
      .preload('user', (user) => user.select('id', 'name'))
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .limit(limit)
  }

  /** What an order consumed, in ingredient id order (the order stock writes lock rows in). */
  async consumedByOrderInStore(storeId: string, orderId: string, trx: TransactionClientContract) {
    return await StockMovement.query({ client: trx })
      .where({ storeId, orderId, type: StockMovementType.CONSUMPTION })
      .orderBy('ingredient_id')
      .orderBy('id')
  }

  /** Net consumption per ingredient over business days `from`–`to` (orders, minus cancellations). */
  async consumedBetweenInStore(storeId: string, from: string, to: string) {
    const rows = await db
      .from('stock_movements')
      .where('store_id', storeId)
      .whereIn('type', [StockMovementType.CONSUMPTION, StockMovementType.REVERSAL])
      .whereRaw('(created_at at time zone ?)::date between ? and ?', [BUSINESS_TIMEZONE, from, to])
      .select('ingredient_id')
      .select(db.raw('-sum(quantity) as consumed'))
      .groupBy('ingredient_id')
    return new Map(rows.map((row) => [Number(row.ingredient_id), Number(row.consumed)]))
  }
}
