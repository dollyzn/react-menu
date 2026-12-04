import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import OrderStatus from '#enums/order_status'
import KitchenEvent from '#models/kitchen_event'

/** Orders whose pastries are still to be made, in the kitchen's order. */
const IN_KITCHEN: OrderStatus[] = [OrderStatus.RECEIVED, OrderStatus.PREPARING]

/** The kitchen's queue and taps (ADR 0026), always through the store. */
export default class KitchenRepository {
  /**
   * A tap that made `units` pastries. Stamped now, after the locks were
   * taken: the column's default is the transaction's start, which a tap
   * queued behind another cook's would get wrong.
   */
  async logTapInStore(trx: TransactionClientContract, storeId: string, units: number) {
    await KitchenEvent.create({ storeId, units, createdAt: DateTime.now() }, { client: trx })
  }

  /** The store's taps since `since`, newest first (at most `limit`). */
  async tapsInStore(storeId: string, since: DateTime, limit = 500) {
    const taps = await KitchenEvent.query()
      .where('storeId', storeId)
      .where('createdAt', '>=', since.toSQL()!)
      .orderBy('createdAt', 'desc')
      .limit(limit)
    return taps.map((tap) => ({ at: tap.createdAt.toMillis(), units: tap.units }))
  }

  /** Pastries still to make per order in the kitchen, oldest order first. */
  async queueInStore(storeId: string) {
    const rows = await db
      .from('orders as o')
      .join('order_items as oi', 'oi.order_id', 'o.id')
      .where('o.store_id', storeId)
      .whereIn('o.status', IN_KITCHEN)
      .where('oi.requires_preparation', true)
      .groupBy('o.id', 'o.created_at')
      .orderBy('o.created_at', 'asc')
      .orderBy('o.id', 'asc')
      .select('o.id')
      .select(db.raw('sum(oi.quantity - oi.prepared_quantity) as units'))
    return rows.map((row) => ({ orderId: row.id as string, units: Number(row.units) }))
  }

  /** Pastries an order of the store has for the kitchen. */
  async unitsOfOrderInStore(storeId: string, orderId: string) {
    const row = await db
      .from('order_items as oi')
      .join('orders as o', 'o.id', 'oi.order_id')
      .where({ 'o.store_id': storeId, 'oi.order_id': orderId, 'oi.requires_preparation': true })
      .sum('oi.quantity as units')
      .first()
    return Number(row?.units ?? 0)
  }

  /** Of these menu lines (a bag), the pastries: items of the store whose category goes to the kitchen. */
  async unitsOfLinesInStore(storeId: string, lines: { itemId: string; quantity: number }[]) {
    if (lines.length === 0) return 0
    const cooked = await db
      .from('items as i')
      .join('categories as c', 'c.id', 'i.category_id')
      .where('c.store_id', storeId)
      .where('c.requires_preparation', true)
      .whereIn(
        'i.id',
        lines.map((line) => line.itemId)
      )
      .select('i.id')
    const ids = new Set(cooked.map((row) => row.id as string))
    return lines.reduce((sum, line) => sum + (ids.has(line.itemId) ? line.quantity : 0), 0)
  }
}
