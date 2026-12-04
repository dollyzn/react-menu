import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import OrderStatus from '#enums/order_status'
import type Order from '#models/order'
import type Store from '#models/store'
import KitchenRepository from '#repositories/kitchen_repository'
import { estimateWait, kitchenPace, PACE_DAYS, type WaitEstimate } from '#kitchen/wait_estimate'

/**
 * The live wait (ADR 0026, `#kitchen/wait_estimate`): the kitchen's queue
 * and pace, plus the store's frying minutes. For a new order (the menu, the
 * bag) and for one order (its tracking page, receipt and WhatsApp notice).
 */
@inject()
export default class WaitTimeService {
  constructor(private kitchen: KitchenRepository) {}

  /**
   * How long a new order would take now: the whole queue and its pastries
   * (`lines`, the bag; none: one pastry). A closed store takes no order
   * "now": its fixed estimate.
   */
  async forNewOrder(
    store: Store,
    lines: { itemId: string; quantity: number }[] = []
  ): Promise<WaitEstimate> {
    if (!store.isOpen) return { minutes: store.pickupEtaMinutes, live: false }
    const [pace, queue, own] = [
      await this.pace(store.id),
      await this.kitchen.queueInStore(store.id),
      lines.length ? await this.kitchen.unitsOfLinesInStore(store.id, lines) : 1,
    ]
    // A bag of drinks only: ready as soon as it is placed.
    if (own === 0 && pace !== null) return { minutes: 0, live: true }
    const ahead = queue.reduce((sum, row) => sum + row.units, 0)
    return this.estimate(store, pace, ahead + own)
  }

  /**
   * How long this order still takes: the pastries of the orders before it
   * and its own still to make. Null once it is out of the kitchen (ready,
   * handed over, cancelled) or has nothing left to make. Before it is paid,
   * the whole queue is ahead.
   */
  async forOrder(order: Order, store: Store): Promise<WaitEstimate | null> {
    const waiting = order.status === OrderStatus.PENDING_PAYMENT
    if (
      !waiting &&
      order.status !== OrderStatus.RECEIVED &&
      order.status !== OrderStatus.PREPARING
    ) {
      return null
    }
    const pace = await this.pace(store.id)
    const queue = await this.kitchen.queueInStore(store.id)
    const position = queue.findIndex((row) => row.orderId === order.id)
    const own = waiting
      ? await this.kitchen.unitsOfOrderInStore(store.id, order.id)
      : (queue[position]?.units ?? 0)
    // Nothing of its own to make (drinks, or all made): no wait to tell.
    if (own === 0) return null
    const ahead = (position < 0 ? queue : queue.slice(0, position)).reduce(
      (sum, row) => sum + row.units,
      0
    )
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
    const since = DateTime.now().minus({ days: PACE_DAYS })
    return kitchenPace(await this.kitchen.tapsInStore(storeId, since))
  }
}
