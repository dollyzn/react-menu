import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import vine from '@vinejs/vine'
import type { Infer } from '@vinejs/vine/types'
import type { AssistantStockForecast, AssistantStockStatus } from '@react-menu/contracts'
import StockMovementType from '#enums/stock_movement_type'
import Ingredient from '#models/ingredient'
import InventoryService from '#services/inventory_service'
import IngredientRepository from '#repositories/ingredient_repository'
import { assertOneEntryPerIngredient, stockAfter } from '#inventory/movements'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import {
  type ToolDefinition,
  ToolError,
  dateField,
  isoDate,
  managers,
  object,
  period,
  round3,
} from '#assistant/tools/shared'

/** Stock: the forecast and counting it (managers). */

const stockForecastInput = vine.create(
  vine.object({
    baseFrom: isoDate,
    baseTo: isoDate,
    days: vine.number().withoutDecimals().min(1).max(30),
  })
)

const STOCK_ORDER: Record<AssistantStockStatus, number> = { out: 0, short: 1, low: 2, ok: 3 }

export const stockForecast: ToolDefinition = {
  name: 'stock_forecast',
  description:
    'Estoque de cada insumo agora e quanto vai precisar nos próximos dias, se as vendas repetirem um período base (ex.: base = o último sábado, days = 1 para "vai faltar algo no sábado?"). Sem um dia pedido, use os últimos 7 dias como base. Status: out (acabou), short (não dá para o período), low (fica abaixo do mínimo), ok. base.consumed false: nada foi consumido na base (loja fechada, sem vendas): a previsão não diz nada; diga isso e tente outra base.',
  inputSchema: object(
    {
      baseFrom: dateField('Primeiro dia do período usado como base de consumo.'),
      baseTo: dateField('Último dia da base, inclusive.'),
      days: { type: 'integer', description: 'Quantos dias à frente prever (1 a 30).' },
    },
    ['baseFrom', 'baseTo', 'days']
  ),
  validate: (input) => stockForecastInput.validate(input),
  roles: managers,
  async run(input: Infer<typeof stockForecastInput>, ctx): Promise<AssistantStockForecast> {
    const base = period(input.baseFrom, input.baseTo)
    const empty = {
      enabled: false,
      base: { from: base.from, to: base.to, days: base.days, consumed: false },
      days: input.days,
      ingredients: [],
    }
    if (!ctx.store.inventoryEnabled) return empty

    // One after the other: inside a transaction they share one connection.
    const ingredients = await Ingredient.query().where('storeId', ctx.store.id).orderBy('name')
    const used = await db
      .from('stock_movements')
      .where('store_id', ctx.store.id)
      .whereIn('type', [StockMovementType.CONSUMPTION, StockMovementType.REVERSAL])
      .whereRaw('(created_at at time zone ?)::date between ? and ?', [
        BUSINESS_TIMEZONE,
        base.from,
        base.to,
      ])
      .select('ingredient_id')
      .select(db.raw('-sum(quantity) as consumed'))
      .groupBy('ingredient_id')
    const consumed = new Map(used.map((row) => [Number(row.ingredient_id), Number(row.consumed)]))
    return {
      ...empty,
      base: { ...empty.base, consumed: [...consumed.values()].some((value) => value > 0) },
      enabled: true,
      ingredients: ingredients
        .map((ingredient) => {
          const dailyUse = round3(Math.max(0, consumed.get(ingredient.id) ?? 0) / base.days)
          const need = round3(dailyUse * input.days)
          const stock = ingredient.stockQuantity
          const status: AssistantStockStatus =
            stock <= 0
              ? 'out'
              : stock < need
                ? 'short'
                : stock - need < ingredient.minStock
                  ? 'low'
                  : 'ok'
          return {
            id: ingredient.id,
            name: ingredient.name,
            unit: ingredient.unit,
            badge: ingredient.badge,
            stock,
            minStock: ingredient.minStock,
            dailyUse,
            need,
            status,
          }
        })
        .sort(
          (a, b) => STOCK_ORDER[a.status] - STOCK_ORDER[b.status] || a.name.localeCompare(b.name)
        ),
    }
  },
}

const recordStockInput = vine.create(
  vine.object({
    movements: vine
      .array(
        vine.object({
          ingredientId: vine.number().withoutDecimals().positive(),
          type: vine.enum([
            StockMovementType.PURCHASE,
            StockMovementType.WASTE,
            StockMovementType.ADJUSTMENT,
          ]),
          quantity: vine.number().min(0).max(1_000_000),
          note: vine.string().trim().maxLength(200).optional(),
        })
      )
      .minLength(1)
      .maxLength(50),
  })
)

function isLegacyEntry(input: unknown) {
  return (
    typeof input === 'object' &&
    input !== null &&
    !('movements' in input) &&
    'ingredientId' in input
  )
}

export const recordStock: ToolDefinition = {
  name: 'record_stock',
  description:
    'Lança movimentações de estoque, uma por insumo: purchase (compra: soma), waste (perda: tira) ou adjustment (contagem: o estoque passa a ser a quantidade). Tudo o que a pessoa pediu vai numa chamada só (uma lista em movements): ela aprova ou recusa de uma vez. Os ids dos insumos vêm de stock_forecast. Quantidade na unidade do insumo (1 kg de um insumo em g = 1000).',
  inputSchema: object(
    {
      movements: {
        type: 'array',
        items: object(
          {
            ingredientId: { type: 'integer' },
            type: { type: 'string', enum: ['purchase', 'waste', 'adjustment'] },
            quantity: { type: 'number', description: 'Na unidade do insumo (g, kg, un, l...).' },
            note: { type: 'string', description: 'Opcional: observação ("compra no atacado").' },
          },
          ['ingredientId', 'type', 'quantity']
        ),
      },
    },
    ['movements']
  ),
  // A card saved before entries came in a list asked for one entry: approving it records that one.
  validate: (input) =>
    recordStockInput.validate(isLegacyEntry(input) ? { movements: [input] } : input),
  roles: managers,
  approval: {
    async preview(input: Infer<typeof recordStockInput>, ctx, toolCallId) {
      assertOneEntryPerIngredient(input.movements)
      const ids = input.movements.map((entry) => entry.ingredientId)
      const repo = await app.container.make(IngredientRepository)
      const ingredients = await repo.findManyInStore(ctx.store.id, ids)
      const byId = new Map(ingredients.map((ingredient) => [ingredient.id, ingredient]))
      const missing = ids.filter((id) => !byId.has(id))
      if (missing.length) {
        throw new ToolError(`Insumos não encontrados nesta loja: ${missing.join(', ')}`)
      }
      return {
        preview: {
          kind: 'record_stock',
          toolCallId,
          rows: input.movements.map((entry) => {
            const ingredient = byId.get(entry.ingredientId)!
            return {
              ingredientId: ingredient.id,
              name: ingredient.name,
              unit: ingredient.unit,
              type: entry.type,
              quantity: entry.quantity,
              before: ingredient.stockQuantity,
              after: stockAfter(entry.type, entry.quantity, ingredient.stockQuantity),
              note: entry.note ?? null,
            }
          }),
        },
        // Nothing to compare: orders keep moving the stock, and a purchase adds whatever it was.
        state: null,
      }
    },
    async apply(input: Infer<typeof recordStockInput>, ctx) {
      const inventory = await app.container.make(InventoryService)
      // All or nothing.
      const ingredients = await inventory.recordMovements(
        ctx.store.id,
        input.movements.map((entry) => ({ ...entry, note: entry.note ?? 'Pelo assistente' })),
        ctx.user.id
      )
      return {
        recorded: ingredients.map((ingredient) => ({
          name: ingredient.name,
          unit: ingredient.unit,
          stockQuantity: ingredient.stockQuantity,
        })),
      }
    },
  },
}
