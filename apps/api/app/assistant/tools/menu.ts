import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import vine from '@vinejs/vine'
import type { Infer } from '@vinejs/vine/types'
import type { AssistantMenuItems } from '@react-menu/contracts'
import { broadcastMenuChanged } from '#helpers/realtime'
import type Item from '#models/item'
import CategoryRepository from '#repositories/category_repository'
import ItemRepository from '#repositories/item_repository'
import StoreRepository from '#repositories/store_repository'
import InventoryService from '#services/inventory_service'
import RecipeRepository from '#repositories/recipe_repository'
import IngredientRepository from '#repositories/ingredient_repository'
import { missingIngredients, optionBlock, soldOutReasons, type ItemStock } from '#menu/availability'
import ItemService from '#services/item_service'
import {
  CHANGED_SINCE,
  type CardRows,
  type ToolDefinition,
  ToolError,
  everyone,
  managers,
  money,
  object,
  asRead,
  sameName,
  seenOf,
  staleAsChanged,
} from '#assistant/tools/shared'

/** The menu: listing items, prices and availability, new items, an item's details. */

const menuItemsInput = vine.create(
  vine.object({
    search: vine.string().trim().maxLength(60).optional(),
    category: vine.string().trim().maxLength(60).optional(),
  })
)

export const menuItems: ToolDefinition = {
  name: 'menu_items',
  description:
    'Itens do cardápio (até 80): id, nome, categoria, preço, isAvailable (o interruptor do item: false = pausado à mão), onSale (se o cliente consegue pedir agora; false = aparece "Esgotado" no cardápio), os grupos de escolha (ex.: "Escolha o queijo") e os adicionais que oferece e, quando a loja controla estoque, quantas unidades ainda dá para fazer. Para cada item que não está à venda, soldOut diz por quê (pausado, falta insumo da receita do item, ou um grupo obrigatório sem opções suficientes à venda, com as opções bloqueadas) e os insumos em falta (estoque, quanto uma unidade gasta e o que cada um bloqueia). Use para explicar um "Esgotado" e antes de alterar preços, pausar itens ou mexer nos grupos de um item, para ter os ids.',
  inputSchema: object({
    search: { type: 'string', description: 'Opcional: trecho do nome do item.' },
    category: { type: 'string', description: 'Opcional: trecho do nome da categoria.' },
  }),
  validate: (input) => menuItemsInput.validate(input),
  roles: everyone,
  async run(input: Infer<typeof menuItemsInput>, ctx): Promise<AssistantMenuItems> {
    const repo = await app.container.make(ItemRepository)
    const items = await repo.searchInStore(
      ctx.store.id,
      { name: input.search, category: input.category },
      80
    )
    const inventory = await app.container.make(InventoryService)
    const capacity = await inventory.capacities(ctx.store)
    const stockOf = (item: Item): ItemStock => ({
      isAvailable: item.isAvailable,
      stockLeft: capacity.items.get(item.id) ?? null,
      groups: item.optionGroups.map((group) => ({
        id: group.id,
        name: group.name,
        minChoices: group.minChoices,
        allowRepeat: group.allowRepeat,
        options: group.options.map((option) => ({
          name: option.name,
          isAvailable: option.isAvailable,
          stockLeft: capacity.addons.get(option.id) ?? null,
        })),
      })),
    })
    const rows = items.map((item) => ({ item, reasons: soldOutReasons(stockOf(item)) }))
    const missing = await missingFor(
      ctx.store.id,
      rows.filter((row) => row.reasons.length),
      capacity.addons
    )
    return {
      inventory: ctx.store.inventoryEnabled,
      items: rows.map(({ item, reasons }) => ({
        id: item.id,
        name: item.name,
        category: item.category.name,
        price: item.price,
        isAvailable: item.isAvailable,
        onSale: reasons.length === 0,
        stockLeft: capacity.items.get(item.id) ?? null,
        groups: item.optionGroups.map((group) => group.name),
        addons: item.addons.map((addon) => addon.name),
        ...(reasons.length && {
          soldOut: { reasons, missingIngredients: missing.get(item.id) ?? [] },
        }),
      })),
    }
  },
}

/**
 * The ingredients missing for each sold-out item: its own recipe's, and
 * those of the options out of stock in the groups that block it.
 */
async function missingFor(
  storeId: string,
  rows: { item: Item; reasons: ReturnType<typeof soldOutReasons> }[],
  addonCapacity: Map<string, number>
) {
  const result = new Map<string, ReturnType<typeof missingIngredients>>()
  if (rows.length === 0) return result
  const blockedOptions = (item: Item, reasons: ReturnType<typeof soldOutReasons>) => {
    const groups = new Set(
      reasons.flatMap((reason) => (reason.kind === 'group' ? [reason.groupId] : []))
    )
    return item.optionGroups
      .filter((group) => groups.has(group.id))
      .flatMap((group) => group.options)
      .filter(
        (option) =>
          optionBlock({
            isAvailable: option.isAvailable,
            stockLeft: addonCapacity.get(option.id) ?? null,
          }) === 'stock'
      )
  }
  const recipes = await app.container.make(RecipeRepository)
  const itemIds = rows
    .filter((row) => row.reasons.some((r) => r.kind === 'stock'))
    .map((row) => row.item.id)
  const addonIds = [
    ...new Set(rows.flatMap((row) => blockedOptions(row.item, row.reasons).map((o) => o.id))),
  ]
  // One after the other (inside a transaction they share one connection).
  const itemRecipes = await recipes.rowsInStore(storeId, 'item', itemIds)
  const addonRecipes = await recipes.rowsInStore(storeId, 'addon', addonIds)
  const ingredientIds = [
    ...new Set([...itemRecipes, ...addonRecipes].map((row) => row.ingredientId)),
  ]
  const ingredientRepo = await app.container.make(IngredientRepository)
  const found = await ingredientRepo.findManyInStore(storeId, ingredientIds)
  const ingredients = new Map(found.map((row) => [row.id, row]))
  for (const { item, reasons } of rows) {
    const owners = [
      ...(reasons.some((reason) => reason.kind === 'stock')
        ? [{ name: item.name, recipe: itemRecipes.filter((row) => row.ownerId === item.id) }]
        : []),
      ...blockedOptions(item, reasons).map((option) => ({
        name: option.name,
        recipe: addonRecipes.filter((row) => row.ownerId === option.id),
      })),
    ]
    result.set(item.id, missingIngredients(owners, ingredients))
  }
  return result
}

const updateItemsInput = vine.create(
  vine.object({
    changes: vine
      .array(
        vine.object({
          itemId: vine.string().uuid(),
          price: vine.number().min(0.01).max(99999.99).optional(),
          isAvailable: vine.boolean().optional(),
          // The same limits as update_item_details.
          name: vine.string().trim().minLength(2).maxLength(120).optional(),
          description: vine.string().trim().maxLength(500).nullable().optional(),
        })
      )
      .minLength(1)
      .maxLength(50)
      .distinct('itemId'),
    summary: vine.string().trim().minLength(1).maxLength(160),
  })
)

export const updateItems: ToolDefinition = {
  name: 'update_items',
  description:
    'Altera itens do cardápio, vários num cartão só: preço, pausa (isAvailable false) ou volta a vender (true), nome e descrição (description null apaga). Pede aprovação: a pessoa vê o antes e o depois e confirma. Pegue os ids com menu_items. Preços finais em reais (ex.: 17.5), já calculados; textos finais, já escritos.',
  inputSchema: object(
    {
      changes: {
        type: 'array',
        items: object(
          {
            itemId: { type: 'string', format: 'uuid' },
            price: { type: 'number', description: 'Opcional: novo preço final.' },
            isAvailable: {
              type: 'boolean',
              description: 'Opcional: false pausa, true volta a vender.',
            },
            name: { type: 'string', description: 'Opcional: novo nome.' },
            description: {
              type: ['string', 'null'],
              description: 'Opcional: nova descrição (até 500 caracteres); null apaga.',
            },
          },
          ['itemId']
        ),
      },
      summary: {
        type: 'string',
        description: 'Uma linha dizendo o que muda ("+R$ 2 nos pastéis doces").',
      },
    },
    ['changes', 'summary']
  ),
  validate: async (input) => {
    const data = await updateItemsInput.validate(input)
    const empty = data.changes.find(
      (change) =>
        change.price === undefined &&
        change.isAvailable === undefined &&
        change.name === undefined &&
        change.description === undefined
    )
    if (empty) throw new ToolError('Diga o que muda em cada item.')
    return data
  },
  roles: managers,
  approval: {
    async preview(input: Infer<typeof updateItemsInput>, ctx, toolCallId) {
      const repo = await app.container.make(ItemRepository)
      const items = await repo.findManyInStore(
        ctx.store.id,
        input.changes.map((change) => change.itemId)
      )
      const byId = new Map(items.map((item) => [item.id, item]))
      const missing = input.changes.filter((change) => !byId.has(change.itemId))
      if (missing.length)
        throw new ToolError(
          `Itens não encontrados nesta loja: ${missing.map((c) => c.itemId).join(', ')}`
        )
      const rows = input.changes.map((change) => {
        const item = byId.get(change.itemId)!
        return {
          itemId: item.id,
          name: item.name,
          before: {
            price: item.price,
            isAvailable: item.isAvailable,
            name: item.name,
            description: item.description || null,
          },
          after: {
            price: change.price === undefined ? item.price : money(change.price),
            isAvailable: change.isAvailable ?? item.isAvailable,
            name: change.name ?? item.name,
            description:
              change.description === undefined
                ? item.description || null
                : change.description || null,
          },
        }
      })
      return {
        preview: { kind: 'update_items', toolCallId, summary: input.summary, rows },
        // What the card read: refused if a field it changes isn't the same anymore.
        state: items.map((item) => ({ id: item.id, seen: seenOf(item) })),
      }
    },
    async apply(input: Infer<typeof updateItemsInput>, ctx, state: CardRows | null) {
      if (!state) throw new ToolError(CHANGED_SINCE)
      const read = new Map(state.map((row) => [row.id, row]))
      const service = await app.container.make(ItemService)
      // All or nothing; rows already at these values count as done (a repeat).
      const updated = await staleAsChanged(() =>
        service.bulkUpdateForStore(
          ctx.store.id,
          input.changes.map((change) => ({
            id: change.itemId,
            ...asRead(read.get(change.itemId)),
            price: change.price === undefined ? undefined : money(change.price),
            isAvailable: change.isAvailable,
            name: change.name,
            description: change.description === undefined ? undefined : change.description || null,
          }))
        )
      )
      // What was saved: rows already at these values aren't counted.
      return { updated }
    },
  },
}

const createMenuItemsInput = vine.create(
  vine.object({
    categories: vine
      .array(
        vine.object({
          name: vine.string().trim().minLength(2).maxLength(60),
          items: vine
            .array(
              vine.object({
                name: vine.string().trim().minLength(2).maxLength(120),
                price: vine.number().min(0.01).max(99999.99),
                description: vine.string().trim().maxLength(500).optional(),
              })
            )
            .minLength(1)
            .maxLength(60),
        })
      )
      .minLength(1)
      .maxLength(12),
  })
)

export const createMenuItems: ToolDefinition = {
  name: 'create_menu_items',
  description:
    'Cria itens no cardápio, agrupados por categoria (usa a categoria com o mesmo nome se já existir, senão cria). Os itens entram pausados e sem foto, para a pessoa revisar e ativar. Use ao montar o cardápio a partir de uma foto ou lista. Pede aprovação.',
  inputSchema: object(
    {
      categories: {
        type: 'array',
        items: object(
          {
            name: { type: 'string' },
            items: {
              type: 'array',
              items: object(
                {
                  name: { type: 'string' },
                  price: { type: 'number', description: 'Preço em reais.' },
                  description: { type: 'string', description: 'Opcional, curta.' },
                },
                ['name', 'price']
              ),
            },
          },
          ['name', 'items']
        ),
      },
    },
    ['categories']
  ),
  validate: async (input) => {
    const data = await createMenuItemsInput.validate(input)
    if (data.categories.reduce((sum, category) => sum + category.items.length, 0) > 120) {
      throw new ToolError('No máximo 120 itens por vez.')
    }
    return data
  },
  roles: managers,
  approval: {
    async preview(input: Infer<typeof createMenuItemsInput>, ctx, toolCallId) {
      const repo = await app.container.make(CategoryRepository)
      const existing = await repo.allInStore(ctx.store.id)
      return {
        preview: {
          kind: 'create_menu_items',
          toolCallId,
          categories: input.categories.map((category) => ({
            name: category.name,
            isNew: !existing.some((row) => sameName(row.name, category.name)),
            items: category.items.map((item) => ({
              name: item.name,
              price: money(item.price),
              description: item.description ?? null,
            })),
          })),
        },
        state: null,
      }
    },
    async apply(input: Infer<typeof createMenuItemsInput>, ctx) {
      const stores = await app.container.make(StoreRepository)
      const categoryRepo = await app.container.make(CategoryRepository)
      const itemRepo = await app.container.make(ItemRepository)
      const created = await db.transaction(async (trx) => {
        // Two approvals at once would both create a category neither sees yet.
        await stores.lock(ctx.store.id, trx)
        let categories = 0
        let items = 0
        const existing = await categoryRepo.allInStore(ctx.store.id, trx)
        let nextCategoryOrder = Math.max(0, ...existing.map((row) => row.order)) + 1
        for (const draft of input.categories) {
          let category = existing.find((row) => sameName(row.name, draft.name))
          if (!category) {
            category = await categoryRepo.create(
              {
                storeId: ctx.store.id,
                name: draft.name,
                order: nextCategoryOrder++,
                requiresPreparation: true,
              },
              trx
            )
            existing.push(category)
            categories++
          }
          const current = await itemRepo.inCategory(category.id, trx)
          let nextOrder = Math.max(0, ...current.map((row) => row.order)) + 1
          for (const item of draft.items) {
            // Already there (a repeated approval, or the same name): left alone.
            if (current.some((row) => sameName(row.name, item.name))) continue
            const row = await itemRepo.create(
              {
                categoryId: category.id,
                name: item.name,
                price: money(item.price),
                description: item.description ?? null,
                isAvailable: false,
                order: nextOrder++,
              },
              trx
            )
            current.push(row)
            items++
          }
        }
        return { categories, items }
      })
      broadcastMenuChanged(ctx.store.id)
      return created
    },
  },
}

const itemDetailsInput = vine.create(
  vine.object({
    itemId: vine.string().uuid(),
    name: vine.string().trim().minLength(2).maxLength(120).optional(),
    description: vine.string().trim().maxLength(500).nullable().optional(),
  })
)

export const updateItemDetails: ToolDefinition = {
  name: 'update_item_details',
  description:
    'Muda o nome e/ou a descrição de um item do cardápio (ex.: escrever descrições curtas e apetitosas). description null apaga a descrição. Pegue o id com menu_items. Pede aprovação.',
  inputSchema: object(
    {
      itemId: { type: 'string', format: 'uuid' },
      name: { type: 'string', description: 'Opcional: o novo nome.' },
      description: {
        type: ['string', 'null'],
        description: 'Opcional: a nova descrição (até 500 caracteres).',
      },
    },
    ['itemId']
  ),
  validate: async (input) => {
    const data = await itemDetailsInput.validate(input)
    if (data.name === undefined && data.description === undefined) {
      throw new ToolError('Diga o novo nome ou a nova descrição.')
    }
    return data
  },
  roles: managers,
  approval: {
    async preview(input: Infer<typeof itemDetailsInput>, ctx, toolCallId) {
      const repo = await app.container.make(ItemRepository)
      const [item] = await repo.findManyInStore(ctx.store.id, [input.itemId])
      if (!item) throw new ToolError('Item não encontrado nesta loja.')
      return {
        preview: {
          kind: 'item_details',
          toolCallId,
          before: { name: item.name, description: item.description },
          after: {
            name: input.name ?? item.name,
            description: input.description === undefined ? item.description : input.description,
          },
        },
        // The texts the card read: refused if one it changes isn't the same anymore.
        state: { name: item.name, description: item.description },
      }
    },
    async apply(
      input: Infer<typeof itemDetailsInput>,
      ctx,
      state: { name: string; description: string | null } | null
    ) {
      if (!state) throw new ToolError(CHANGED_SINCE)
      const repo = await app.container.make(ItemRepository)
      const service = await app.container.make(ItemService)
      const after = {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.description !== undefined && { description: input.description || null }),
      }
      // Only the texts this card changes: another card of the same answer may
      // have changed the price meanwhile.
      const item = await db.transaction(async (trx) => {
        const current = await repo.lockByIdInStore(input.itemId, ctx.store.id, trx)
        const stale = (Object.keys(after) as (keyof typeof after)[]).some(
          (field) => (current[field] || null) !== (state[field] || null)
        )
        if (stale) throw new ToolError(CHANGED_SINCE)
        return await service.update(ctx.store.id, current.id, after, trx)
      })
      broadcastMenuChanged(ctx.store.id)
      return { name: item.name, description: item.description }
    },
  },
}
