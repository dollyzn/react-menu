import app from '@adonisjs/core/services/app'
import vine from '@vinejs/vine'
import type { JSONSchema7 } from 'ai'
import { DateTime } from 'luxon'
import type { AssistantApprovalPreview } from '@react-menu/contracts'
import OrderChannel from '#enums/order_channel'
import OrderStatus from '#enums/order_status'
import StoreRole from '#enums/store_role'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { MAX_REPORT_DAYS } from '#reports/sales'
import AppException from '#exceptions/app_exception'
import type Order from '#models/order'
import { ACTIVE_STATUSES } from '#orders/order_state'
import OrderRepository from '#repositories/order_repository'
import type { ToolContext } from '#assistant/types'

/** Helpers every tool module shares: the definition type, periods, roles, schema builders. */

export { moneyOf as money } from '#helpers/money'

export { roundQuantity as round3 } from '#inventory/movements'

export const isoDate = vine
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/)

/** A business-day period, from ≤ to, up to a year. */
export function period(from: string, to: string) {
  const start = DateTime.fromISO(from, { zone: BUSINESS_TIMEZONE })
  const end = DateTime.fromISO(to, { zone: BUSINESS_TIMEZONE })
  if (!start.isValid || !end.isValid) throw new ToolError('Data inválida: use AAAA-MM-DD.')
  if (end < start) throw new ToolError('A data final vem antes da inicial.')
  const days = Math.round(end.diff(start, 'days').days) + 1
  if (days > MAX_REPORT_DAYS) throw new ToolError('Escolha um período de até um ano.')
  return { from: start.toISODate()!, to: end.toISODate()!, days, start }
}

/** A failure the model should read and explain (not a crash). */
export class ToolError extends Error {}

/** "2× Pastel de Carne, 1× Coca-Cola", with the names the staff screens show. */
export const linesText = (
  lines: { quantity: number; name: string; displayName: string | null }[]
) => lines.map((line) => `${line.quantity}× ${line.displayName ?? line.name}`).join(', ')

export const itemsLine = (order: Order) => linesText(order.items)

export type ToolDefinition = {
  name: string
  /** What the model reads to decide when to call it (pt-BR, like the people using it). */
  description: string
  inputSchema: JSONSchema7
  validate: (input: unknown) => Promise<any>
  /** Store roles allowed to use it. Everyone else gets "Sem permissão" (never the data). */
  roles: StoreRole[]
  /** Reads run right away. */
  run?: (input: any, ctx: ToolContext) => Promise<unknown>
  /**
   * Writes wait for the person's approval: `preview` reads what will change
   * (shown on the approval card), `apply` runs after the yes, with the
   * `state` the preview kept. `preview` runs again when the answer comes, as
   * a check, with that state in `saved` (null the first time).
   */
  approval?: {
    preview: (
      input: any,
      ctx: ToolContext,
      toolCallId: string,
      saved?: any
    ) => Promise<{ preview: AssistantApprovalPreview; state: unknown }>
    apply: (input: any, ctx: ToolContext, state: any) => Promise<unknown>
  }
}

export const object = (
  properties: Record<string, JSONSchema7>,
  required: string[] = []
): JSONSchema7 => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

export const dateField = (description: string): JSONSchema7 => ({
  type: 'string',
  format: 'date',
  description,
})

// As in the panel: attendants work the orders board and the POS (orders,
// menu, whether the store is open); stock, reports and store settings,
// opening and closing it included, are the managers'.
export const managers = [StoreRole.MANAGER]

export const everyone = [StoreRole.MANAGER, StoreRole.ATTENDANT]

export const noInput = vine.create(vine.object({}))

export const orderRef = {
  number: vine.number().withoutDecimals().positive(),
  date: isoDate.clone().optional(),
}

/** `orderRef` as the model reads it. */
export const orderFields = {
  number: { type: 'integer', description: 'O número do pedido (#12 → 12).' },
  date: dateField('Opcional: o dia do pedido (AAAA-MM-DD); padrão hoje.'),
} satisfies Record<string, JSONSchema7>

/** A customer's phone as the model (and the card) may see it: the last digits. */
export const maskPhone = (phone: string | null) => (phone ? `•• ${phone.slice(-4)}` : null)

/** A store's order by its number on a business day (numbers start again each day). */
export async function orderByNumber(ctx: ToolContext, number: number, date?: string) {
  const day = date ?? DateTime.now().setZone(BUSINESS_TIMEZONE).toISODate()!
  const orders = await app.container.make(OrderRepository)
  const order = await orders.findByNumberInStore(ctx.store.id, number, day)
  if (!order) throw new ToolError(`Não achei o pedido #${number} de ${day}.`)
  return order
}

/**
 * Still on today's board: not handed over nor cancelled, and not an online
 * order whose payment hasn't come (POS and partner orders held for the
 * machine are there).
 */
export const onBoard = (order: Pick<Order, 'status' | 'channel'>) =>
  order.status === OrderStatus.PENDING_PAYMENT
    ? order.channel !== OrderChannel.ONLINE
    : ACTIVE_STATUSES.includes(order.status as (typeof ACTIVE_STATUSES)[number])

/**
 * An order by its number, as far as the person's own screens go: managers
 * have the whole history, attendants only today's board.
 */
export async function orderOnScreen(ctx: ToolContext, ref: { number: number; date?: string }) {
  if (ctx.role === StoreRole.MANAGER) return await orderByNumber(ctx, ref.number, ref.date)
  if (ref.date && ref.date !== DateTime.now().setZone(BUSINESS_TIMEZONE).toISODate()) {
    throw new ToolError('Sem permissão: pedidos de outros dias ficam com os gerentes da loja.')
  }
  const order = await orderByNumber(ctx, ref.number)
  if (!onBoard(order)) {
    throw new ToolError(
      `Sem permissão: o pedido #${order.number} não está no quadro de hoje (já foi entregue, cancelado ou espera o pagamento online), e só os gerentes veem os que saíram dele.`
    )
  }
  return order
}

/**
 * The order of a write's card: by its number the first time, then the very
 * order the card showed (after midnight the number is another day's).
 */
export async function orderOfCard(
  ctx: ToolContext,
  ref: { number: number; date?: string },
  saved: { orderId: string } | null | undefined
) {
  if (!saved?.orderId) return await orderOnScreen(ctx, ref)
  const orders = await app.container.make(OrderRepository)
  return await orders.findInStore(ctx.store.id, saved.orderId)
}

/** The same name to a person: case and the spaces around it don't count. */
export const sameName = (a: string, b: string) =>
  a.trim().toLocaleLowerCase('pt-BR') === b.trim().toLocaleLowerCase('pt-BR')

export const CHANGED_SINCE =
  'Isso mudou depois do cartão de aprovação (alguém editou no painel). Consulte de novo e proponha outra vez.'

/**
 * A bulk edit refused because a row changed since the card (409
 * `E_STALE_ROWS`) reads as the cards' usual "changed since".
 */
export async function staleAsChanged<T>(write: () => Promise<T>) {
  try {
    return await write()
  } catch (error) {
    if (error instanceof AppException && error.code === 'E_STALE_ROWS') {
      throw new ToolError(CHANGED_SINCE)
    }
    throw error
  }
}

/** What a bulk card read of a row: the fields it may change, as they were. */
type Read = { price: number; isAvailable: boolean; name: string; description: string | null }

/**
 * A bulk card's state, one entry per row: what it read (`seen`). Cards
 * shown before `seen` existed kept the row's `updatedAt` instead.
 */
export type CardRows = { id: string; seen?: Read; updatedAt?: string }[]

/** The fields of a row a bulk card may change, as the card reads them. */
export const seenOf = (row: Read): Read => ({
  price: row.price,
  isAvailable: row.isAvailable,
  name: row.name,
  description: row.description || null,
})

/**
 * How a bulk card's row is checked when applied: only the fields it changes
 * (another card of the same answer may change the others), or, for cards
 * saved before that, the whole row since the card. No entry: refused.
 */
export function asRead(row: CardRows[number] | undefined) {
  if (row?.seen) return { seen: row.seen }
  if (row?.updatedAt) return { updatedAt: row.updatedAt }
  throw new ToolError(CHANGED_SINCE)
}
