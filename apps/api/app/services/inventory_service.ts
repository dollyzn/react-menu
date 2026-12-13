import { broadcastStoreEvent } from '#helpers/realtime'
import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import StockMovementType from '#enums/stock_movement_type'
import type Addon from '#models/addon'
import Ingredient from '#models/ingredient'
import {
  assertMovement,
  assertOneEntryPerIngredient,
  assertUnitChangeable,
  movementDelta,
  roundQuantity,
  shortageMessage,
} from '#inventory/movements'
import type Item from '#models/item'
import type Order from '#models/order'
import Store from '#models/store'
import IngredientRepository, {
  type IngredientListOptions,
} from '#repositories/ingredient_repository'
import RecipeRepository from '#repositories/recipe_repository'
import StockMovementRepository from '#repositories/stock_movement_repository'

type RecipeLine = { ingredientId: number; quantity: number }

/** An order line as far as stock is concerned. */
export type StockLine = { itemId: string | null; addonIds: string[]; quantity: number }

type Needs = Map<number, { quantity: number; itemIds: Set<string> }>

/** After the commit: menus open in the panel read availability again (realtime is a hint). */
function stockChanged(storeId: string) {
  broadcastStoreEvent({ type: 'stock.changed', storeId })
}

/**
 * Stock writes touch ingredient rows in id order (`assertStock`,
 * `lockInStore`, consumption, reversal), so two transactions never wait
 * on each other's rows the other way round (a deadlock in Postgres).
 */
function byIngredientId<T>(needs: Map<number, T>) {
  return [...needs].sort(([a], [b]) => a - b)
}

const nameTaken = () =>
  new AppException('Já existe um ingrediente com esse nome', 422, 'E_INGREDIENT_NAME_TAKEN')

/** Two saves of the same name at once: the unique index answers, as the check would have. */
function sameNameRace(error: unknown): never {
  if ((error as { code?: string }).code === '23505') throw nameTaken()
  throw error
}

@inject()
export default class InventoryService {
  constructor(
    private repo: IngredientRepository,
    private recipes: RecipeRepository,
    private stockMovements: StockMovementRepository
  ) {}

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
    return await db
      .transaction(async (trx) => {
        await this.repo.lockNamesInStore(storeId, trx)
        if (await this.repo.nameTakenInStore(storeId, data.name, undefined, trx)) throw nameTaken()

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
          await ingredient.useTransaction(trx).refresh()
        }
        return ingredient
      })
      .catch(sameNameRace)
  }

  async update(
    storeId: string,
    id: number,
    data: Partial<
      Pick<Ingredient, 'name' | 'unit' | 'minStock' | 'icon' | 'iconColor' | 'iconLabel'>
    >
  ) {
    return await db
      .transaction(async (trx) => {
        // Locked: an order can't take stock between the unit check and the save.
        const locked = await this.repo.lockManyInStore(storeId, [id], trx)
        const ingredient = locked.get(id)!
        // Renamed to another ingredient's name (any case): refused like a new one.
        if (data.name !== undefined) {
          await this.repo.lockNamesInStore(storeId, trx)
          if (await this.repo.nameTakenInStore(storeId, data.name, id, trx)) throw nameTaken()
        }
        if (data.unit !== undefined && data.unit !== ingredient.unit) {
          assertUnitChangeable(ingredient, {
            recipes: await this.repo.recipeCount(id, trx),
            hasHistory: await this.stockMovements.anyInStore(storeId, id, trx),
          })
        }
        // Badge parts left null stay automatic: they follow a rename.
        ingredient.merge(data)
        await ingredient.useTransaction(trx).save()
        return ingredient
      })
      .catch(sameNameRace)
  }

  async remove(storeId: string, id: number) {
    const ingredient = await this.repo.findInStore(storeId, id)
    await ingredient.delete()
    // Recipes that used it lose a limit.
    stockChanged(storeId)
  }

  /** The ingredient's last 50 movements, with the order's number and who recorded it. */
  async movements(storeId: string, id: number) {
    await this.repo.findInStore(storeId, id)
    const movements = await this.stockMovements.recentInStore(storeId, id)
    return movements.map((movement) => ({
      id: movement.id,
      storeId: movement.storeId,
      ingredientId: movement.ingredientId,
      type: movement.type,
      quantity: movement.quantity,
      orderId: movement.orderId,
      orderNumber: movement.order?.number ?? null,
      userId: movement.userId,
      userName: movement.user?.name ?? null,
      note: movement.note,
      createdAt: movement.createdAt.toISO()!,
    }))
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
      // Locked first, in id order: a count or a waste reads the stock no
      // order can move before it is written.
      const locked = await this.repo.lockManyInStore(
        storeId,
        entries.map((entry) => entry.ingredientId),
        trx
      )
      const ingredients: Ingredient[] = []
      for (const entry of entries) {
        const ingredient = locked.get(entry.ingredientId)!
        assertMovement(entry, ingredient)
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

  /**
   * Replaces what one unit of an item or add-on takes: each ingredient once,
   * all of them the store's (422 `E_INVALID_INGREDIENT`).
   */
  async setRecipe(storeId: string, owner: Item | Addon, lines: RecipeLine[]) {
    await this.setRecipes(storeId, [{ owner, lines }])
  }

  /**
   * Several recipes at once, all or nothing (Pipo's card). `outer`: the
   * caller's transaction (it checks the recipes it read first); the caller
   * then broadcasts after its commit.
   */
  async setRecipes(
    storeId: string,
    recipes: { owner: Item | Addon; lines: RecipeLine[] }[],
    outer?: TransactionClientContract
  ) {
    for (const recipe of recipes) assertOneEntryPerIngredient(recipe.lines)
    const run = async (trx: TransactionClientContract) => {
      const ids = [...new Set(recipes.flatMap((recipe) => recipe.lines.map((l) => l.ingredientId)))]
      // Locked like an update's: a unit change can't pass its recipe check
      // while this recipe is being written.
      const valid = await this.repo.lockInStore(storeId, ids, trx)
      if (valid.length !== ids.length) {
        throw new AppException('Ingrediente não encontrado nesta loja', 422, 'E_INVALID_INGREDIENT')
      }
      for (const { owner, lines } of recipes) {
        await this.recipes.replace(
          owner,
          lines.map((line) => ({ ...line, quantity: roundQuantity(line.quantity) })),
          trx
        )
      }
    }
    if (outer) return await run(outer)
    await db.transaction(run)
    stockChanged(storeId)
  }

  /**
   * How many units of each item and add-on the stock still makes (the
   * scarcest ingredient of its recipe decides). Only for stores that track
   * stock, and only for things with a recipe; the rest are unlimited.
   */
  async capacities(store: Store, trx?: TransactionClientContract) {
    if (!store.inventoryEnabled) return { items: new Map<string, number>(), addons: new Map() }
    // One after the other: inside a transaction they share one connection.
    const items = await this.recipes.capacitiesInStore(store.id, 'item', trx)
    const addons = await this.recipes.capacitiesInStore(store.id, 'addon', trx)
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
  async needsOf(
    storeId: string,
    lines: StockLine[],
    trx?: TransactionClientContract
  ): Promise<Needs> {
    const needs: Needs = new Map()
    const itemIds = [...new Set(lines.flatMap((line) => (line.itemId ? [line.itemId] : [])))]
    const addonIds = [...new Set(lines.flatMap((line) => line.addonIds))]
    const itemRecipes = await this.recipes.rowsInStore(storeId, 'item', itemIds, trx)
    const addonRecipes = await this.recipes.rowsInStore(storeId, 'addon', addonIds, trx)

    const add = (ingredientId: number, quantity: number, itemId: string | null) => {
      const need = needs.get(ingredientId) ?? { quantity: 0, itemIds: new Set<string>() }
      need.quantity = roundQuantity(need.quantity + quantity)
      if (itemId) need.itemIds.add(itemId)
      needs.set(ingredientId, need)
    }
    for (const line of lines) {
      for (const row of itemRecipes.filter((recipe) => recipe.ownerId === line.itemId)) {
        add(row.ingredientId, row.quantity * line.quantity, line.itemId)
      }
      for (const addonId of line.addonIds) {
        for (const row of addonRecipes.filter((recipe) => recipe.ownerId === addonId)) {
          add(row.ingredientId, row.quantity * line.quantity, line.itemId)
        }
      }
    }
    return needs
  }

  /** Needs of an existing order (for consuming its stock). */
  async requirementsFor(order: Order, trx: TransactionClientContract) {
    const lines = await order.related('items').query().useTransaction(trx).preload('addons')
    return await this.needsOf(
      order.storeId,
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
    const needs = await this.needsOf(store.id, lines, trx)
    if (needs.size === 0) return

    for (const ingredient of await this.repo.lockInStore(store.id, [...needs.keys()], trx)) {
      const need = needs.get(ingredient.id)!
      if (ingredient.stockQuantity + 1e-9 >= need.quantity) continue
      const involved = lines.filter((line) => line.itemId && need.itemIds.has(line.itemId))
      throw new AppException(
        shortageMessage(ingredient, need.quantity, involved),
        422,
        'E_OUT_OF_STOCK',
        { ingredient: ingredient.name, itemIds: [...need.itemIds] }
      )
    }
  }

  /** Deducts an order's ingredients once (idempotent via stock_consumed_at). */
  async consumeForOrder(order: Order, trx: TransactionClientContract) {
    if (order.stockConsumedAt) return
    const store = await Store.findOrFail(order.storeId, { client: trx })
    if (!store.inventoryEnabled) return
    await this.consume(order, await this.requirementsFor(order, trx), trx)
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
    await this.consume(order, await this.needsOf(store.id, lines, trx), trx)
  }

  /** Puts back what an order consumed (used when it is cancelled). */
  async reverseForOrder(order: Order, trx: TransactionClientContract) {
    if (!order.stockConsumedAt) return
    for (const movement of await this.stockMovements.consumedByOrderInStore(
      order.storeId,
      order.id,
      trx
    )) {
      await this.move(
        { id: movement.ingredientId, storeId: movement.storeId },
        StockMovementType.REVERSAL,
        -movement.quantity,
        trx,
        { orderId: order.id }
      )
    }
    order.stockConsumedAt = null
  }

  /** Takes the needs from the stock under the order, in ingredient id order. */
  private async consume(order: Order, needs: Needs, trx: TransactionClientContract) {
    for (const [ingredientId, { quantity }] of byIngredientId(needs)) {
      await this.move(
        { id: ingredientId, storeId: order.storeId },
        StockMovementType.CONSUMPTION,
        -quantity,
        trx,
        { orderId: order.id }
      )
    }
    order.stockConsumedAt ??= DateTime.now()
  }

  private async move(
    ingredient: { id: number; storeId: string },
    type: StockMovementType,
    delta: number,
    trx: TransactionClientContract,
    meta: { userId?: string; orderId?: string; note?: string } = {}
  ) {
    const quantity = roundQuantity(delta)
    if (quantity === 0) return
    // An ingredient gone meanwhile (deleted with its recipes): nothing to record.
    if (!(await this.repo.addStockInStore(ingredient.storeId, ingredient.id, quantity, trx))) return
    await this.stockMovements.record(
      {
        storeId: ingredient.storeId,
        ingredientId: ingredient.id,
        type,
        quantity,
        orderId: meta.orderId ?? null,
        userId: meta.userId ?? null,
        note: meta.note ?? null,
      },
      trx
    )
  }
}
