import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import vine from '@vinejs/vine'
import type { Infer } from '@vinejs/vine/types'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { AssistantRecipe, AssistantRecipes } from '@react-menu/contracts'
import { broadcastStoreEvent } from '#helpers/realtime'
import { containing } from '#helpers/like'
import Addon from '#models/addon'
import Ingredient from '#models/ingredient'
import Item from '#models/item'
import InventoryService from '#services/inventory_service'
import { roundQuantity } from '#inventory/movements'
import {
  CHANGED_SINCE,
  type ToolDefinition,
  ToolError,
  managers,
  object,
} from '#assistant/tools/shared'

/** Recipes: what one unit of an item or add-on takes of each ingredient (managers). */

type Owner = Item | Addon

const kindOf = (owner: Owner): 'item' | 'addon' => (owner instanceof Item ? 'item' : 'addon')

/** The owner's recipe as Pipo reads it (loaded with `ingredients`). */
function recipeOf(owner: Owner): AssistantRecipe {
  return {
    kind: kindOf(owner),
    id: owner.id,
    name: owner.name,
    category: owner instanceof Item ? (owner.category?.name ?? null) : null,
    lines: owner.ingredients
      .map((ingredient) => ({
        ingredientId: ingredient.id,
        ingredient: ingredient.name,
        unit: ingredient.unit,
        quantity: Number(ingredient.$extras.pivot_quantity),
        stock: ingredient.stockQuantity,
      }))
      .sort((a, b) => a.ingredient.localeCompare(b.ingredient, 'pt-BR')),
  }
}

/** A recipe as saved, to see whether it changed since the card. */
const recipeSnapshot = (owner: Owner) =>
  owner.ingredients
    .map((ingredient) => `${ingredient.id}:${Number(ingredient.$extras.pivot_quantity)}`)
    .sort()
    .join(',')

async function itemsInStore(storeId: string, trx?: TransactionClientContract) {
  return Item.query({ client: trx })
    .whereHas('category', (category) => category.where('store_id', storeId))
    .preload('category')
    .preload('ingredients')
}

const recipesInput = vine.create(
  vine.object({
    ingredient: vine.string().trim().maxLength(60).optional(),
    search: vine.string().trim().maxLength(60).optional(),
  })
)

export const recipes: ToolDefinition = {
  name: 'recipes',
  description:
    'Receitas (ficha técnica): quanto uma unidade de cada item ou adicional gasta de cada insumo, na unidade do insumo (g, kg, un, ml, l), com o estoque atual. ingredient: os itens e adicionais que usam esse insumo; search: os itens e adicionais com esse nome (com ou sem receita); sem nenhum dos dois, todos os que têm receita. Também lista os insumos da loja que batem com ingredient (com ids, para set_recipe). Use para ver quem gasta um insumo, conferir se a quantidade faz sentido para a unidade do insumo, e antes de set_recipe.',
  inputSchema: object({
    ingredient: { type: 'string', description: 'Opcional: trecho do nome do insumo.' },
    search: { type: 'string', description: 'Opcional: trecho do nome do item ou adicional.' },
  }),
  validate: (input) => recipesInput.validate(input),
  roles: managers,
  async run(input: Infer<typeof recipesInput>, ctx): Promise<AssistantRecipes> {
    const items = await itemsInStore(ctx.store.id)
    const addons = await Addon.query().where('storeId', ctx.store.id).preload('ingredients')
    const word = (text: string) => text.toLocaleLowerCase('pt-BR')
    const matches = (owner: Owner) => {
      if (input.search && !word(owner.name).includes(word(input.search))) return false
      if (input.ingredient) {
        return owner.ingredients.some((ingredient) =>
          word(ingredient.name).includes(word(input.ingredient!))
        )
      }
      // Without a name, only what has a recipe.
      return Boolean(input.search) || owner.ingredients.length > 0
    }
    const found = [...items, ...addons].filter(matches)
    const ingredients = input.ingredient
      ? await Ingredient.query()
          .where('storeId', ctx.store.id)
          .whereILike('name', containing(input.ingredient))
          .orderBy('name')
          .limit(20)
      : []
    return {
      inventory: ctx.store.inventoryEnabled,
      total: found.length,
      recipes: found.slice(0, 60).map(recipeOf),
      ingredients: ingredients.map((ingredient) => ({
        id: ingredient.id,
        name: ingredient.name,
        unit: ingredient.unit,
        stock: ingredient.stockQuantity,
      })),
    }
  },
}

const lineInput = vine.object({
  ingredientId: vine.number().withoutDecimals().positive(),
  quantity: vine.number().min(0.001).max(100_000),
})

const setRecipeInput = vine.create(
  vine.object({
    changes: vine
      .array(
        vine.object({
          itemId: vine.string().uuid().optional(),
          addonId: vine.string().uuid().optional(),
          set: vine.array(lineInput).maxLength(30).optional(),
          remove: vine.array(vine.number().withoutDecimals().positive()).maxLength(30).optional(),
        })
      )
      .minLength(1)
      .maxLength(30),
  })
)

type Change = Infer<typeof setRecipeInput>['changes'][number]

const ownerKey = (change: Change) =>
  change.itemId ? `item:${change.itemId}` : `addon:${change.addonId}`

/** The owners of the changes, from this store, keyed `item:<id>` / `addon:<id>`. */
async function ownersOf(storeId: string, changes: Change[], trx?: TransactionClientContract) {
  const itemIds = changes.flatMap((change) => (change.itemId ? [change.itemId] : []))
  const addonIds = changes.flatMap((change) => (change.addonId ? [change.addonId] : []))
  const items = itemIds.length
    ? await Item.query({ client: trx })
        .whereIn('id', itemIds)
        // Locked while a card is applied: two approvals of one recipe can't both pass the check.
        .if(trx, (query) => query.forUpdate())
        .whereHas('category', (category) => category.where('store_id', storeId))
        .preload('category')
        .preload('ingredients')
    : []
  const addons = addonIds.length
    ? await Addon.query({ client: trx })
        .where('storeId', storeId)
        .whereIn('id', addonIds)
        .if(trx, (query) => query.forUpdate())
        .preload('ingredients')
    : []
  const owners = new Map<string, Owner>([
    ...items.map((item) => [`item:${item.id}`, item] as const),
    ...addons.map((addon) => [`addon:${addon.id}`, addon] as const),
  ])
  if (owners.size !== changes.length) {
    throw new ToolError('Um dos itens ou adicionais não existe nesta loja. Consulte recipes.')
  }
  return owners
}

/** The owner's recipe after the change: `set` adds or changes, `remove` takes out. */
function linesAfter(owner: Owner, change: Change) {
  const lines = new Map(
    owner.ingredients.map((ingredient) => [
      ingredient.id,
      Number(ingredient.$extras.pivot_quantity),
    ])
  )
  for (const id of change.remove ?? []) lines.delete(id)
  for (const line of change.set ?? []) lines.set(line.ingredientId, roundQuantity(line.quantity))
  return [...lines].map(([ingredientId, quantity]) => ({ ingredientId, quantity }))
}

type SetRecipeState = {
  key: string
  before: string
  lines: { ingredientId: number; quantity: number }[]
}[]

export const setRecipe: ToolDefinition = {
  name: 'set_recipe',
  description:
    'Ajusta receitas de itens e/ou adicionais, várias de uma vez num cartão só (tudo ou nada). Em cada mudança, itemId ou addonId (um dos dois) e: set (insumos que entram ou mudam de quantidade, na unidade do insumo: 80 g = 80 num insumo em g, 0.08 num em kg) e/ou remove (ids de insumos que saem). O resto da receita fica como está. Pegue os ids com recipes. Pede aprovação.',
  inputSchema: object(
    {
      changes: {
        type: 'array',
        items: object({
          itemId: { type: 'string', format: 'uuid', description: 'O item (ou use addonId).' },
          addonId: { type: 'string', format: 'uuid', description: 'O adicional (ou use itemId).' },
          set: {
            type: 'array',
            items: object(
              {
                ingredientId: { type: 'integer' },
                quantity: { type: 'number', description: 'Por unidade, na unidade do insumo.' },
              },
              ['ingredientId', 'quantity']
            ),
          },
          remove: { type: 'array', items: { type: 'integer' } },
        }),
      },
    },
    ['changes']
  ),
  validate: async (input) => {
    const data = await setRecipeInput.validate(input)
    for (const change of data.changes) {
      if (Boolean(change.itemId) === Boolean(change.addonId)) {
        throw new ToolError('Em cada mudança, informe itemId ou addonId (um dos dois).')
      }
      if (!change.set?.length && !change.remove?.length) {
        throw new ToolError('Diga os insumos que entram, mudam (set) ou saem (remove).')
      }
    }
    const keys = data.changes.map(ownerKey)
    if (new Set(keys).size !== keys.length) {
      throw new ToolError('Junte as mudanças de um mesmo item ou adicional numa só.')
    }
    return data
  },
  roles: managers,
  approval: {
    async preview(input: Infer<typeof setRecipeInput>, ctx, toolCallId) {
      const owners = await ownersOf(ctx.store.id, input.changes)
      const ids = [
        ...new Set(
          input.changes.flatMap((change) => (change.set ?? []).map((l) => l.ingredientId))
        ),
      ]
      const ingredients = ids.length
        ? await Ingredient.query().where('storeId', ctx.store.id).whereIn('id', ids)
        : []
      if (ingredients.length !== ids.length) {
        throw new ToolError(
          'Um dos insumos não existe nesta loja. Consulte recipes ou stock_forecast.'
        )
      }
      const byId = new Map(ingredients.map((ingredient) => [ingredient.id, ingredient]))
      for (const owner of owners.values()) {
        for (const ingredient of owner.ingredients) byId.set(ingredient.id, ingredient)
      }
      const rows = input.changes.map((change) => {
        const owner = owners.get(ownerKey(change))!
        const before = new Map(
          owner.ingredients.map((row) => [row.id, Number(row.$extras.pivot_quantity)])
        )
        const after = new Map(linesAfter(owner, change).map((l) => [l.ingredientId, l.quantity]))
        const all = [...new Set([...before.keys(), ...after.keys()])]
        return {
          kind: kindOf(owner),
          id: owner.id,
          name: owner.name,
          lines: all
            .map((id) => ({
              ingredient: byId.get(id)!.name,
              unit: byId.get(id)!.unit,
              before: before.get(id) ?? null,
              after: after.get(id) ?? null,
            }))
            .sort((a, b) => a.ingredient.localeCompare(b.ingredient, 'pt-BR')),
        }
      })
      const state: SetRecipeState = input.changes.map((change) => {
        const owner = owners.get(ownerKey(change))!
        return {
          key: ownerKey(change),
          before: recipeSnapshot(owner),
          lines: linesAfter(owner, change),
        }
      })
      // What the card showed: applied as is, and only over the recipes it read.
      return { preview: { kind: 'recipes', toolCallId, rows }, state }
    },
    async apply(input: Infer<typeof setRecipeInput>, ctx, state: SetRecipeState | null) {
      if (!state) throw new ToolError(CHANGED_SINCE)
      const inventory = await app.container.make(InventoryService)
      await db.transaction(async (trx) => {
        const owners = await ownersOf(ctx.store.id, input.changes, trx)
        for (const row of state) {
          const owner = owners.get(row.key)
          if (!owner || recipeSnapshot(owner) !== row.before) throw new ToolError(CHANGED_SINCE)
        }
        await inventory.setRecipes(
          ctx.store.id,
          state.map((row) => ({ owner: owners.get(row.key)!, lines: row.lines })),
          trx
        )
      })
      broadcastStoreEvent({ type: 'stock.changed', storeId: ctx.store.id })
      return { recipes: state.length }
    },
  },
}
