import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import OrderStatus from '#enums/order_status'
import type Order from '#models/order'
import type Store from '#models/store'
import { estimateWait, kitchenPace, PACE_DAYS, type WaitEstimate } from '#kitchen/wait_estimate'

/** Orders whose pastries are still to be made, in the kitchen's order. */
const IN_KITCHEN: OrderStatus[] = [OrderStatus.RECEIVED, OrderStatus.PREPARING]

/**
 * The live wait (`#kitchen/wait_estimate`): the kitchen's queue and pace,
 * plus the store's frying minutes. For the menu (a new order), and for one
 * order (its tracking page, receipt and WhatsApp notice).
 */
export default class WaitTimeService {
  /** How long a new order would take now (the menu, the bag): the whole queue and one pastry. */
  async forNewOrder(store: Store): Promise<WaitEstimate> {
    const [pace, queue] = await Promise.all([this.pace(store.id), this.queue(store.id)])
    const ahead = queue.reduce((sum, row) => sum + row.units, 0)
    return this.estimate(store, pace, ahead + 1)
  }

  /**
   * How long this order still takes: the pastries of the orders before it
   * and its own still to make. Null once it is out of the kitchen (ready,
   * handed over, cancelled). Before it is paid, the whole queue is ahead.
   */
  async forOrder(order: Order, store: Store): Promise<WaitEstimate | null> {
    const waiting = order.status === OrderStatus.PENDING_PAYMENT
    if (!waiting && !IN_KITCHEN.includes(order.status)) return null
    const [pace, queue] = await Promise.all([this.pace(store.id), this.queue(store.id)])
    const position = queue.findIndex((row) => row.orderId === order.id)
    const ahead = (position < 0 ? queue : queue.slice(0, position)).reduce(
      (sum, row) => sum + row.units,
      0
    )
    const own = waiting ? await this.unitsOf(order.id) : (queue[position]?.units ?? 0)
    // Nothing of its own to make (drinks): it is ready as soon as it enters the kitchen.
    if (own === 0) return { minutes: 0, live: true }
    return this.estimate(store, pace, ahead + own)
  }

  private estimate(store: Store, pace: number | null, units: number) {
    return estimateWait({
      units,
      pace,
      fryMinutes: store.fryMinutes,
      fixedMinutes: store.pickupEtaMinutes,
    })
  }

  /** Minutes per pastry from the last week's taps (null until enough). */
  private async pace(storeId: string) {
    const rows = await db
      .from('kitchen_events')
      .where('store_id', storeId)
      .where('created_at', '>=', DateTime.now().minus({ days: PACE_DAYS }).toSQL()!)
      .orderBy('created_at', 'desc')
      .limit(500)
      .select('created_at', 'units')
    return kitchenPace(
      rows.map((row) => ({ at: new Date(row.created_at).getTime(), units: Number(row.units) }))
    )
  }

  /** Pastries still to make per order in the kitchen, oldest order first. */
  private async queue(storeId: string) {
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

  private async unitsOf(orderId: string) {
    const row = await db
      .from('order_items')
      .where({ order_id: orderId, requires_preparation: true })
      .sum('quantity as units')
      .first()
    return Number(row?.units ?? 0)
  }
}
