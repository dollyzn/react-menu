import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import vine from '@vinejs/vine'
import type { Infer } from '@vinejs/vine/types'
import type { AssistantMenuItems } from '@react-menu/contracts'
import { broadcastMenuChanged } from '#helpers/realtime'
import Category from '#models/category'
import Item from '#models/item'
import InventoryService from '#services/inventory_service'
import ItemService from '#services/item_service'
import {
  type ToolDefinition,
  ToolError,
  everyone,
  managers,
  money,
  object,
} from '#assistant/tools/shared'
import { containing } from '#helpers/like'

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
    'Itens do cardápio (até 80): id, nome, categoria, preço, se está à venda, os grupos de escolha (ex.: "Escolha o queijo") e os adicionais que oferece e, quando a loja controla estoque, quantas unidades ainda dá para fazer. Use antes de alterar preços, pausar itens ou mexer nos grupos de um item, para ter os ids.',
  inputSchema: object({
    search: { type: 'string', description: 'Opcional: trecho do nome do item.' },
    category: { type: 'string', description: 'Opcional: trecho do nome da categoria.' },
  }),
  validate: (input) => menuItemsInput.validate(input),
  roles: everyone,
  async run(input: Infer<typeof menuItemsInput>, ctx): Promise<AssistantMenuItems> {
    const items = await Item.query()
      .whereHas('category', (category) => {
        category.where('store_id', ctx.store.id)
        if (input.category) category.whereILike('name', containing(input.category))
      })
      .if(input.search, (query) => query.whereILike('name', containing(input.search ?? '')))
      .preload('category')
      .preload('optionGroups', (groups) => groups.orderBy('item_option_groups.order', 'asc'))
      .preload('addons')
      .orderBy('category_id')
      .orderBy('order')
      .limit(80)
    const inventory = await app.container.make(InventoryService)
    const { items: capacity } = await inventory.capacities(ctx.store)
    return {
      inventory: ctx.store.inventoryEnabled,
      items: items.map((item) => ({
        id: item.id,
        name: item.name,
        category: item.category.name,
        price: item.price,
        isAvailable: item.isAvailable,
        stockLeft: capacity.get(item.id) ?? null,
        groups: item.optionGroups.map((group) => group.name),
        addons: item.addons.map((addon) => addon.name),
      })),
    }
  },
}

const updateItemsInput = vine.create(
  vine.object({
    changes: vine
      .array(
        vine.object({
          itemId: vine.string().uuid(),
          price: vine.number().min(0.01).max(99999.99).optional(),
          isAvailable: vine.boolean().optional(),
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
    'Altera o preço e/ou pausa (isAvailable false) ou volta a vender (true) itens do cardápio. Pede aprovação: a pessoa vê o antes e o depois e confirma. Pegue os ids com menu_items. Preços finais em reais (ex.: 17.5), já calculados.',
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
  validate: (input) => updateItemsInput.validate(input),
  roles: managers,
  approval: {
    async preview(input: Infer<typeof updateItemsInput>, ctx, toolCallId) {
      const items = await Item.query()
        .whereIn(
          'id',
          input.changes.map((change) => change.itemId)
        )
        .whereHas('category', (category) => category.where('store_id', ctx.store.id))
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
          before: { price: item.price, isAvailable: item.isAvailable },
          after: {
            price: change.price === undefined ? item.price : money(change.price),
            isAvailable: change.isAvailable ?? item.isAvailable,
          },
        }
      })
      return {
        preview: { kind: 'update_items', toolCallId, summary: input.summary, rows },
        state: items.map((item) => ({ id: item.id, updatedAt: item.updatedAt.toISO() })),
      }
    },
    async apply(
      input: Infer<typeof updateItemsInput>,
      ctx,
      state: { id: string; updatedAt: string }[]
    ) {
      const seen = new Map(state.map((row) => [row.id, row.updatedAt]))
      const service = await app.container.make(ItemService)
      // All or nothing; rows already at these values count as done (a repeat).
      await service.bulkUpdateForStore(
        ctx.store.id,
        input.changes.map((change) => ({
          id: change.itemId,
          updatedAt: seen.get(change.itemId)!,
          price: change.price === undefined ? undefined : money(change.price),
          isAvailable: change.isAvailable,
        }))
      )
      return { updated: input.changes.length }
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

const sameName = (a: string, b: string) =>
  a.trim().toLocaleLowerCase('pt-BR') === b.trim().toLocaleLowerCase('pt-BR')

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
      const existing = await Category.query().where('storeId', ctx.store.id)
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
      const created = await db.transaction(async (trx) => {
        let categories = 0
        let items = 0
        const existing = await Category.query({ client: trx })
          .where('storeId', ctx.store.id)
          .forUpdate()
        let nextCategoryOrder = Math.max(0, ...existing.map((row) => row.order)) + 1
        for (const draft of input.categories) {
          let category = existing.find((row) => sameName(row.name, draft.name))
          if (!category) {
            category = await Category.create(
              {
                storeId: ctx.store.id,
                name: draft.name,
                order: nextCategoryOrder++,
                requiresPreparation: true,
              },
              { client: trx }
            )
            existing.push(category)
            categories++
          }
          const current = await Item.query({ client: trx }).where('categoryId', category.id)
          let nextOrder = Math.max(0, ...current.map((row) => row.order)) + 1
          for (const item of draft.items) {
            // Already there (a repeated approval, or the same name): left alone.
            if (current.some((row) => sameName(row.name, item.name))) continue
            const row = await Item.create(
              {
                categoryId: category.id,
                name: item.name,
                price: money(item.price),
                description: item.description ?? null,
                isAvailable: false,
                order: nextOrder++,
              },
              { client: trx }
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
      const item = await Item.query()
        .where('id', input.itemId)
        .whereHas('category', (category) => category.where('store_id', ctx.store.id))
        .first()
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
        state: null,
      }
    },
    async apply(input: Infer<typeof itemDetailsInput>, ctx) {
      const items = await app.container.make(ItemService)
      const item = await items.update(ctx.store.id, input.itemId, {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.description !== undefined && { description: input.description }),
      })
      return { name: item.name, description: item.description }
    },
  },
}
