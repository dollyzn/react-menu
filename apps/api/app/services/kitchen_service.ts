import db from '@adonisjs/lucid/services/db'
import type { ProductionBatch } from '@react-menu/contracts'
import CancelRequestStatus from '#enums/cancel_request_status'
import OrderStatus from '#enums/order_status'
import { batchIngredients, type RecipeRow } from '#kitchen/batch_ingredients'
import { buildProductionQueue, type PendingUnit } from '#kitchen/production_queue'
import Order from '#models/order'
import { addonGroups, addonLabels } from '#models/order_item_addon'
import Store from '#models/store'

type OwnedRecipeRow = RecipeRow & { owner_id: string }

export default class KitchenService {
  /** What to make next, grouped into batches with their total ingredients. */
  async queue(storeId: string): Promise<ProductionBatch[]> {
    const store = await Store.findOrFail(storeId)
    const orders = await Order.query()
      .where({ storeId })
      .whereIn('status', [OrderStatus.RECEIVED, OrderStatus.PREPARING])
      .preload('items', (items) =>
        items.where('requiresPreparation', true).preload('addons').orderBy('id')
      )
      .preload('partner')
      .preload('cancelRequests', (requests) =>
        requests.where('status', CancelRequestStatus.PENDING)
      )
      .orderBy('createdAt', 'asc')
    // Whose it is and whether someone asked to cancel it (ADR 0024): on each unit.
    const tags = new Map(
      orders.map((order) => [
        order.id,
        {
          partnerName: order.partner?.name ?? null,
          orderNotes: order.notes,
          cancelRequested: order.cancelRequests.length > 0,
        },
      ])
    )

    const pending: (PendingUnit & {
      addonIds: string[]
      addonGroups: ReturnType<typeof addonGroups>
    })[] = orders.flatMap((order, orderIndex) =>
      order.items.map((line) => ({
        orderId: order.id,
        orderNumber: order.number,
        orderIndex,
        lineId: line.id,
        itemId: line.itemId,
        // "Pastel de Frango com Catupiry" when a choice renames it; the picks
        // the name says aren't listed again.
        name: line.displayName ?? line.name,
        addons: addonLabels(line.addons.filter((addon) => !addon.inName)),
        addonGroups: addonGroups(line.addons.filter((addon) => !addon.inName)),
        picks: addonLabels(line.addons),
        addonIds: line.addons.flatMap((addon) => (addon.addonId ? [addon.addonId] : [])),
        notes: line.notes,
        remaining: line.quantity - line.preparedQuantity,
      }))
    )

    const batches = buildProductionQueue(pending, store.kitchenBatchLookahead)
    const recipes = await this.recipes(pending)

    return batches.map((batch) => {
      const first = pending.find((unit) => unit.lineId === batch.units[0].lineId)!
      const rows = [
        ...(first.itemId ? (recipes.items.get(first.itemId) ?? []) : []),
        ...first.addonIds.flatMap((id) => recipes.addons.get(id) ?? []),
      ]
      return {
        ...batch,
        units: batch.units.map((unit) => ({ ...unit, ...tags.get(unit.orderId)! })),
        addonGroups: first.addonGroups,
        ingredients: batchIngredients(rows, batch.quantity),
      }
    })
  }

  /** The recipes of the items and add-ons in the queue, by item and by add-on. */
  private async recipes(pending: { itemId: string | null; addonIds: string[] }[]) {
    const itemIds = [...new Set(pending.flatMap((unit) => (unit.itemId ? [unit.itemId] : [])))]
    const addonIds = [...new Set(pending.flatMap((unit) => unit.addonIds))]
    return {
      items: await this.recipeRows('item_ingredients', 'item_id', itemIds),
      addons: await this.recipeRows('addon_ingredients', 'addon_id', addonIds),
    }
  }

  /** One recipe table's rows for these owners, with the ingredient's name, unit and look. */
  private async recipeRows(
    table: 'item_ingredients' | 'addon_ingredients',
    owner: 'item_id' | 'addon_id',
    ids: string[]
  ) {
    const rows: OwnedRecipeRow[] = ids.length
      ? await db
          .from(`${table} as r`)
          .join('ingredients as i', 'i.id', 'r.ingredient_id')
          .whereIn(`r.${owner}`, ids)
          .select(
            `r.${owner} as owner_id`,
            'i.name',
            'i.unit',
            'i.icon',
            'i.icon_color',
            'i.icon_label',
            'r.quantity'
          )
      : []
    const byOwner = new Map<string, OwnedRecipeRow[]>()
    for (const row of rows) byOwner.set(row.owner_id, [...(byOwner.get(row.owner_id) ?? []), row])
    return byOwner
  }
}
