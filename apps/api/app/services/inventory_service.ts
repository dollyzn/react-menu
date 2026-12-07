import { broadcastStoreEvent } from '#helpers/realtime'
import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import StockMovementType from '#enums/stock_movement_type'
import Addon from '#models/addon'
import Ingredient from '#models/ingredient'
import { assertOneEntryPerIngredient, movementDelta, roundQuantity } from '#inventory/movements'
import Item from '#models/item'
import type Order from '#models/order'
import StockMovement from '#models/stock_movement'
import Store from '#models/store'
import IngredientRepository, {
  type IngredientListOptions,
} from '#repositories/ingredient_repository'
import { sameText } from '#helpers/like'

type RecipeLine = { ingredientId: number; quantity: number }

/** An order line as far as stock is concerned. */
export type StockLine = { itemId: string | null; addonIds: string[]; quantity: number }

/** After the commit: menus open in the panel read availability again (realtime is a hint). */
function stockChanged(storeId: string) {
  broadcastStoreEvent({ type: 'stock.changed', storeId })
}

/**
 * Stock writes touch ingredient rows in id order (`assertStock`,
 * `lockManyInStore`, consumption, reversal), so two transactions never wait
 * on each other's rows the other way round (a deadlock in Postgres).
 */
function byIngredientId<T>(needs: Map<number, T>) {
  return [...needs].sort(([a], [b]) => a - b)
}

@inject()
export default class InventoryService {
  constructor(private repo: IngredientRepository) {}

  async list(storeId: string, options: IngredientListOptions = {}) {
    return await this.repo.paginateInStore(storeId, options)
  }

  /** Counts per filter option (keyed like the table's filters). */
  async facets(storeId: string, options: IngredientListOptions = {}) {
    return await this.repo.facetsInStore(storeId, options.filters)
  }

  async create(
    storeId: string,
    data: {
      name: string
      unit: Ingredient['unit']
      icon?: string | null
      iconColor?: string | null
      iconLabel?: string | false | null
      minStock?: number
      stockQuantity?: number
    },
    userId: string
  ) {
    return await db.transaction(async (trx) => {
      const exists = await this.repo
        .query({ client: trx })
        .where({ storeId })
        .whereRaw(...sameText('name', data.name))
        .first()
      if (exists) throw new AppException('Já existe um ingrediente com esse nome', 422)

      const ingredient = await Ingredient.create(
        {
          storeId,
          name: data.name,
          unit: data.unit,
          icon: data.icon ?? null,
          iconColor: data.iconColor ?? null,
          iconLabel: data.iconLabel ?? null,
          minStock: data.minStock ?? 0,
        },
        { client: trx }
      )
      if (data.stockQuantity) {
        await this.move(ingredient, StockMovementType.ADJUSTMENT, data.stockQuantity, trx, {
          userId,
          note: 'Estoque inicial',
        })
      }
      return ingredient
    })
  }

  async update(
    storeId: string,
    id: number,
    data: Partial<
      Pick<Ingredient, 'name' | 'unit' | 'minStock' | 'icon' | 'iconColor' | 'iconLabel'>
    >
  ) {
    const ingredient = await this.repo.findInStore(storeId, id)
    // Renamed to another ingredient's name (any case): refused like a new one.
    if (data.name !== undefined) {
      const taken = await this.repo
        .query()
        .where({ storeId })
        .whereNot('id', id)
        .whereRaw(...sameText('name', data.name))
        .first()
      if (taken) throw new AppException('Já existe um ingrediente com esse nome', 422)
    }
    // Badge parts left null stay automatic: they follow a rename.
    ingredient.merge(data)
    await ingredient.save()
    return ingredient
  }

  async remove(storeId: string, id: number) {
    const ingredient = await this.repo.findInStore(storeId, id)
    await ingredient.delete()
    // Recipes that used it lose a limit.
    stockChanged(storeId)
  }

  async movements(storeId: string, id: number) {
    await this.repo.findInStore(storeId, id)
    return await StockMovement.query()
      .where('ingredientId', id)
      .orderBy('createdAt', 'desc')
      .limit(50)
  }

  /** Manual stock entry: purchase, waste or a physical count (adjustment). */
  async recordMovement(
    storeId: string,
    id: number,
    input: { type: StockMovementType; quantity: number; note?: string },
    userId: string
  ) {
    const [changed] = await this.recordMovements(storeId, [{ ingredientId: id, ...input }], userId)
    return changed
  }

  /**
   * Several manual entries at once (the assistant's "repõe tudo"): all or
   * nothing, in one transaction; the ingredients come back in the same order.
   */
  async recordMovements(
    storeId: string,
    entries: { ingredientId: number; type: StockMovementType; quantity: number; note?: string }[],
    userId: string
  ) {
    assertOneEntryPerIngredient(entries)
    const changed = await db.transaction(async (trx) => {
      // Locked first, in id order: a count reads the stock no order can move
      // before it is written. Orders take these rows in id order too
      // (byIngredientId), so neither waits on the other the other way round.
      const locked = await this.repo.lockManyInStore(
        storeId,
        entries.map((entry) => entry.ingredientId),
        trx
      )
      const ingredients: Ingredient[] = []
      for (const entry of entries) {
        const ingredient = locked.get(entry.ingredientId)!
        const delta = movementDelta(entry.type, entry.quantity, ingredient.stockQuantity)
        await this.move(ingredient, entry.type, delta, trx, { userId, note: entry.note })
        await ingredient.useTransaction(trx).refresh()
        ingredients.push(ingredient)
      }
      return ingredients
    })
    stockChanged(storeId)
    return changed
  }

  async setItemRecipe(storeId: string, item: Item, lines: RecipeLine[]) {
    await db.transaction(async (trx) => {
      await item
        .useTransaction(trx)
        .related('ingredients')
        .sync(await this.pivot(storeId, lines, trx))
    })
    stockChanged(storeId)
  }

  async setAddonRecipe(storeId: string, addon: Addon, lines: RecipeLine[]) {
    await db.transaction(async (trx) => {
      await addon
        .useTransaction(trx)
        .related('ingredients')
        .sync(await this.pivot(storeId, lines, trx))
    })
    stockChanged(storeId)
  }

  /**
   * How many units of each item and add-on the stock still makes (the
   * scarcest ingredient of its recipe decides). Only for stores that track
   * stock, and only for things with a recipe; the rest are unlimited.
   */
  async capacities(store: Store, trx?: TransactionClientContract) {
    const client = trx ?? db
    const items = new Map<string, number>()
    const addons = new Map<string, number>()
    if (!store.inventoryEnabled) return { items, addons }

    const capacity = (
      table: 'item_ingredients' | 'addon_ingredients',
      key: 'item_id' | 'addon_id'
    ) =>
      client
        .from(`${table} as r`)
        .join('ingredients as i', 'i.id', 'r.ingredient_id')
        .where('i.store_id', store.id)
        .where('r.quantity', '>', 0)
        .groupBy(`r.${key}`)
        .select(`r.${key} as id`)
        .select(db.raw('greatest(min(floor(i.stock_quantity / r.quantity)), 0)::int as units'))
    for (const row of await capacity('item_ingredients', 'item_id')) items.set(row.id, row.units)
    for (const row of await capacity('addon_ingredients', 'addon_id')) addons.set(row.id, row.units)
    return { items, addons }
  }

  /**
   * Items and add-ons that cannot be sold now: switched off by hand, or (when
   * the store tracks stock) missing an ingredient for one unit.
   */
  async unavailable(store: Store, trx?: TransactionClientContract) {
    const { items, addons } = await this.capacities(store, trx)
    const empty = (units: Map<string, number>) =>
      new Set([...units].filter(([, count]) => count < 1).map(([id]) => id))
    return { items: empty(items), addons: empty(addons) }
  }

  /**
   * Ingredient needs of order lines: item recipes × quantity plus add-on
   * recipes × the quantity of the line they belong to.
   */
  async needsOf(lines: StockLine[], trx?: TransactionClientContract) {
    const client = trx ?? db
    const needs = new Map<number, { quantity: number; itemIds: Set<string> }>()
    const itemIds = [...new Set(lines.map((line) => line.itemId).filter(Boolean))] as string[]
    const addonIds = [...new Set(lines.flatMap((line) => line.addonIds))]

    const itemRecipes = itemIds.length
      ? await client.from('item_ingredients').whereIn('item_id', itemIds)
      : []
    const addonRecipes = addonIds.length
      ? await client.from('addon_ingredients').whereIn('addon_id', addonIds)
      : []

    const add = (ingredientId: number, quantity: number, itemId: string | null) => {
      const need = needs.get(ingredientId) ?? { quantity: 0, itemIds: new Set<string>() }
      need.quantity = roundQuantity(need.quantity + quantity)
      if (itemId) need.itemIds.add(itemId)
      needs.set(ingredientId, need)
    }
    for (const line of lines) {
      for (const row of itemRecipes.filter((r) => r.item_id === line.itemId)) {
        add(row.ingredient_id, Number(row.quantity) * line.quantity, line.itemId)
      }
      for (const addonId of line.addonIds) {
        for (const row of addonRecipes.filter((r) => r.addon_id === addonId)) {
          add(row.ingredient_id, Number(row.quantity) * line.quantity, line.itemId)
        }
      }
    }
    return needs
  }

  /** Needs of an existing order (for consuming its stock). */
  async requirementsFor(order: Order, trx: TransactionClientContract) {
    const lines = await order.related('items').query().useTransaction(trx).preload('addons')
    return await this.needsOf(
      lines.map((line) => ({
        itemId: line.itemId,
        addonIds: line.addons.flatMap((addon) => (addon.addonId ? [addon.addonId] : [])),
        quantity: line.quantity,
      })),
      trx
    )
  }

  /**
   * Refuses an order the stock can't make (e.g. 10 egg pastries with one
   * egg). The ingredients are locked until the caller's transaction ends,
   * so two orders can't both take the last unit.
   */
  async assertStock(
    store: Store,
    lines: (StockLine & { name: string })[],
    trx: TransactionClientContract
  ) {
    if (!store.inventoryEnabled) return
    const needs = await this.needsOf(lines, trx)
    if (needs.size === 0) return

    const ingredients = await Ingredient.query({ client: trx })
      .whereIn('id', [...needs.keys()])
      .where('storeId', store.id)
      .orderBy('id')
      .forUpdate()
    for (const ingredient of ingredients) {
      const need = needs.get(ingredient.id)!
      if (ingredient.stockQuantity + 1e-9 >= need.quantity) continue

      const involved = lines.filter((line) => line.itemId && need.itemIds.has(line.itemId))
      const names = [...new Set(involved.map((line) => line.name))]
      let message = `Não temos ${ingredient.name.toLowerCase()} suficiente para este pedido. Diminua a quantidade de ${names.join(', ')}.`
      if (involved.length === 1) {
        const perUnit = need.quantity / involved[0].quantity
        const max = Math.max(0, Math.floor((ingredient.stockQuantity + 1e-9) / perUnit))
        message =
          max === 0
            ? `${names[0]} acabou agora.`
            : `Só dá para fazer ${max} ${names[0]} agora (acabando ${ingredient.name.toLowerCase()}).`
      }
      throw new AppException(message, 422, 'E_OUT_OF_STOCK', {
        ingredient: ingredient.name,
        itemIds: [...need.itemIds],
      })
    }
  }

  /** Deducts an order's ingredients once (idempotent via stock_consumed_at). */
  async consumeForOrder(order: Order, trx: TransactionClientContract) {
    if (order.stockConsumedAt) return
    const store = await Store.findOrFail(order.storeId, { client: trx })
    if (!store.inventoryEnabled) return

    for (const [ingredientId, { quantity }] of byIngredientId(
      await this.requirementsFor(order, trx)
    )) {
      const ingredient = await Ingredient.findOrFail(ingredientId, { client: trx })
      await this.move(ingredient, StockMovementType.CONSUMPTION, -quantity, trx, {
        orderId: order.id,
      })
    }
    order.stockConsumedAt = DateTime.now()
  }

  /**
   * Deducts lines added to an order in the queue, recorded under the order
   * so cancelling it puts them back too. Also when the order itself took no
   * stock (tracking turned on after it was placed): they were checked against
   * the stock, so they take it.
   */
  async consumeForLines(
    order: Order,
    store: Store,
    lines: StockLine[],
    trx: TransactionClientContract
  ) {
    if (!store.inventoryEnabled) return
    for (const [ingredientId, { quantity }] of byIngredientId(await this.needsOf(lines, trx))) {
      const ingredient = await Ingredient.findOrFail(ingredientId, { client: trx })
      await this.move(ingredient, StockMovementType.CONSUMPTION, -quantity, trx, {
        orderId: order.id,
      })
    }
    order.stockConsumedAt ??= DateTime.now()
  }

  /** Puts back what an order consumed (used when it is cancelled). */
  async reverseForOrder(order: Order, trx: TransactionClientContract) {
    if (!order.stockConsumedAt) return

    // In ingredient id order, like every other stock write (see byIngredientId).
    const consumed = await StockMovement.query({ client: trx })
      .where({ orderId: order.id, type: StockMovementType.CONSUMPTION })
      .orderBy('ingredient_id')
      .orderBy('id')
    for (const movement of consumed) {
      const ingredient = await Ingredient.findOrFail(movement.ingredientId, { client: trx })
      await this.move(ingredient, StockMovementType.REVERSAL, -movement.quantity, trx, {
        orderId: order.id,
      })
    }
    order.stockConsumedAt = null
  }

  private async move(
    ingredient: Ingredient,
    type: StockMovementType,
    delta: number,
    trx: TransactionClientContract,
    meta: { userId?: string; orderId?: string; note?: string } = {}
  ) {
    const quantity = roundQuantity(delta)
    if (quantity === 0) return

    // Atomic in SQL so concurrent orders never overwrite each other.
    await Ingredient.query({ client: trx })
      .where('id', ingredient.id)
      .increment('stock_quantity', quantity)
    await StockMovement.create(
      {
        storeId: ingredient.storeId,
        ingredientId: ingredient.id,
        type,
        quantity,
        orderId: meta.orderId ?? null,
        userId: meta.userId ?? null,
        note: meta.note ?? null,
      },
      { client: trx }
    )
  }

  private async pivot(storeId: string, lines: RecipeLine[], trx: TransactionClientContract) {
    const ids = [...new Set(lines.map((line) => line.ingredientId))]
    const valid = new Set(await this.repo.idsInStore(storeId, ids, trx))
    if (valid.size !== ids.length) {
      throw new AppException('Ingrediente não encontrado nesta loja', 422)
    }
    return Object.fromEntries(
      lines.map((line) => [line.ingredientId, { quantity: roundQuantity(line.quantity) }])
    )
  }
}
