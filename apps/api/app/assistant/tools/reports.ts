import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import vine from '@vinejs/vine'
import type { Infer } from '@vinejs/vine/types'
import type {
  AssistantItemSales,
  AssistantItemSalesPeriod,
  AssistantSalesSummary,
} from '@react-menu/contracts'
import DashboardService from '#services/dashboard_service'
import ReportService from '#services/report_service'
import {
  NOT_SALES,
  type ToolDefinition,
  dateField,
  isoDate,
  managers,
  money,
  noInput,
  object,
  period,
} from '#assistant/tools/shared'
import { containing } from '#helpers/like'

/** Sales reports and the day's overview (managers). */

const salesSummaryInput = vine.create(vine.object({ from: isoDate, to: isoDate }))

export const salesSummary: ToolDefinition = {
  name: 'sales_summary',
  description:
    'Relatório de vendas da loja num período de dias (inclusive): faturamento, pedidos, ticket médio, itens vendidos, cancelados, comparação com o período anterior de mesmo tamanho, vendas por dia e por hora, mais vendidos, adicionais, formas de pagamento, canais (online e PDV) e descontos dados (cupons, à mão e promoções, por cupom e por promoção). Use para perguntas sobre vendas, faturamento, horário de pico, mais vendidos e quanto se deu de desconto.',
  inputSchema: object(
    {
      from: dateField('Primeiro dia do período (AAAA-MM-DD, fuso da loja).'),
      to: dateField('Último dia do período, inclusive.'),
    },
    ['from', 'to']
  ),
  validate: (input) => salesSummaryInput.validate(input),
  roles: managers,
  async run(input: Infer<typeof salesSummaryInput>, ctx): Promise<AssistantSalesSummary> {
    const range = period(input.from, input.to)
    const reports = await app.container.make(ReportService)
    const report = await reports.sales(ctx.store.id, { from: range.from, to: range.to })
    return {
      period: report.period,
      previousPeriod: report.previousPeriod,
      summary: report.summary,
      daily: report.period.days <= 62 ? report.daily : null,
      hourly: report.hourly.filter((row) => row.orders > 0),
      topItems: report.items.slice(0, 10),
      topAddons: report.addons.slice(0, 5),
      payments: report.payments.map(({ method, paid, orders, revenue }) => ({
        method,
        paid,
        orders,
        revenue,
      })),
      channels: report.channels,
      discounts: report.discounts,
    }
  },
}

const itemSalesInput = vine.create(
  vine.object({
    query: vine.string().trim().minLength(2).maxLength(60),
    from: isoDate,
    to: isoDate,
    compareFrom: isoDate.clone().optional(),
    compareTo: isoDate.clone().optional(),
  })
)

async function itemSalesIn(storeId: string, query: string, from: string, to: string) {
  const range = period(from, to)
  const rows = await db
    .from('orders')
    .join('order_items', 'order_items.order_id', 'orders.id')
    .where('orders.store_id', storeId)
    .whereBetween('orders.business_date', [range.from, range.to])
    .whereNotIn('orders.status', NOT_SALES)
    .whereILike('order_items.name', containing(query))
    .select('order_items.name')
    .select(db.raw(`to_char(orders.business_date, 'YYYY-MM-DD') as date`))
    .sum('order_items.quantity as units')
    .sum('order_items.total as revenue')
    .groupBy('order_items.name', 'orders.business_date')
  const byDate = new Map<string, { units: number; revenue: number }>()
  for (const row of rows) {
    const day = byDate.get(row.date) ?? { units: 0, revenue: 0 }
    day.units += Number(row.units)
    day.revenue = money(day.revenue + Number(row.revenue))
    byDate.set(row.date, day)
  }
  const daily = Array.from({ length: range.days }, (_, offset) => {
    const date = range.start.plus({ days: offset }).toISODate()!
    return { date, ...(byDate.get(date) ?? { units: 0, revenue: 0 }) }
  })
  const result: AssistantItemSalesPeriod = {
    from: range.from,
    to: range.to,
    units: daily.reduce((sum, day) => sum + day.units, 0),
    revenue: money(daily.reduce((sum, day) => sum + day.revenue, 0)),
    daily: range.days <= 62 ? daily : [],
  }
  return { result, names: rows.map((row) => row.name as string) }
}

export const itemSales: ToolDefinition = {
  name: 'item_sales',
  description:
    'Vendas de um item (ou de vários com o mesmo trecho no nome, ex.: "carne", "caldo") por dia num período, opcionalmente comparadas com outro período. Use para "quanto vendi de X", "X vendeu mais que semana passada?".',
  inputSchema: object(
    {
      query: { type: 'string', description: 'Trecho do nome do item, como aparece no cardápio.' },
      from: dateField('Primeiro dia (AAAA-MM-DD).'),
      to: dateField('Último dia, inclusive.'),
      compareFrom: dateField('Opcional: primeiro dia do período de comparação.'),
      compareTo: dateField('Opcional: último dia do período de comparação.'),
    },
    ['query', 'from', 'to']
  ),
  validate: (input) => itemSalesInput.validate(input),
  roles: managers,
  async run(input: Infer<typeof itemSalesInput>, ctx): Promise<AssistantItemSales> {
    const current = await itemSalesIn(ctx.store.id, input.query, input.from, input.to)
    const compared =
      input.compareFrom && input.compareTo
        ? await itemSalesIn(ctx.store.id, input.query, input.compareFrom, input.compareTo)
        : null
    return {
      query: input.query,
      matches: [...new Set([...current.names, ...(compared?.names ?? [])])].sort(),
      period: current.result,
      comparison: compared?.result ?? null,
    }
  },
}

export const todayOverview: ToolDefinition = {
  name: 'today_overview',
  description:
    'Resumo do dia até agora (como a tela Visão geral): vendas comparadas ao mesmo dia da semana passada até este horário, fila de pedidos, tempo médio da cozinha, visitas e conversão do cardápio online, mais vendidos de hoje, insumos abaixo do mínimo e itens pausados ou esgotados.',
  inputSchema: object({}),
  validate: (input) => noInput.validate(input),
  roles: managers,
  async run(_input, ctx) {
    const dashboard = await app.container.make(DashboardService)
    const today = await dashboard.today(ctx.store.id)
    // The hour-by-hour pace and daily visits are for the page's charts.
    return {
      ...today,
      pace: undefined,
      visits: { ...today.visits, daily: [] },
    }
  },
}
