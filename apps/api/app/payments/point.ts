import { createHash } from 'node:crypto'
import AppException from '#exceptions/app_exception'
import OrderStatus from '#enums/order_status'
import PaymentAttemptStatus from '#enums/payment_attempt_status'
import PaymentStatus from '#enums/payment_status'
import type Order from '#models/order'

/**
 * Mercado Pago's virtual machine for test credentials: serial SBX0000001 on
 * a model's id. Its results are simulated with POST /v1/orders/{id}/events.
 */
export const SANDBOX_TERMINAL = 'NEWLAND_N950__SBX0000001'

/** Detail of an approved charge for several orders that paid none of them: it goes back whole (ADR 0031). */
export const NOT_NEEDED = 'not_needed'

/** How the card machine charges (Mercado Pago's `default_type`). */
export const POINT_PAYMENT_TYPES = ['credit_card', 'debit_card', 'qr'] as const
export type PointPaymentType = (typeof POINT_PAYMENT_TYPES)[number]

/** A card machine of the account, as Mercado Pago lists it. */
export type MercadoPagoTerminal = {
  id: string
  pos_id?: number | null
  store_id?: string | null
  external_pos_id?: string | null
  /** PDV: charges come from the system; STANDALONE: typed on the machine. */
  operating_mode?: 'PDV' | 'STANDALONE' | 'UNDEFINED' | string
}

/** Body of POST /v1/orders for the card machine. */
export type PointOrderInput = {
  type: 'point'
  /** Unique per attempt: letters, numbers, "-" and "_" (up to 64). */
  external_reference: string
  /** ISO 8601 duration, 30 s to 3 h (Mercado Pago's default: 15 min). */
  expiration_time: string
  description: string
  transactions: { payments: { amount: string }[] }
  config: {
    point: { terminal_id: string; print_on_terminal: 'seller_ticket' | 'no_ticket' }
    payment_method?: {
      default_type?: PointPaymentType
      default_installments?: number
      installments_cost?: 'seller' | 'buyer'
    }
  }
}

/**
 * The attempt's external reference: the order id plus a suffix (Mercado
 * Pago wants it unique per charge); `orderIdOf` reads the order back.
 */
export const pointReference = (orderId: string, attempt: string) => `${orderId}_${attempt}`
export const orderIdOf = (reference: string | null | undefined) =>
  reference ? reference.split('_')[0] : null

/**
 * The id of a charge for several orders (ADR 0031) comes from the request's
 * key, so a retry finds the attempt already saved (as a version 8 UUID).
 */
export function batchPaymentId(storeId: string, idempotencyKey: string) {
  const hex = createHash('sha256').update(`${storeId}|${idempotencyKey}`).digest('hex')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-')
}

/** The charge (its `shares` loaded) is for exactly these orders. */
export const isForOrders = (payment: { shares: { orderId: string }[] }, orderIds: string[]) =>
  payment.shares.length === orderIds.length &&
  payment.shares.every((share) => orderIds.includes(share.orderId))

/**
 * The statuses an answer about a charge for several orders may be written
 * over: one read earlier may arrive later, and it never takes back how the
 * charge ended (cancelled, refused, approved). Only a refund comes after an
 * approval. (An approval is written by `PayLaterService.receiveCharge`.)
 */
export function statusesBefore(next: PaymentAttemptStatus) {
  if (next === PaymentAttemptStatus.PENDING) return [PaymentAttemptStatus.PENDING]
  if (next === PaymentAttemptStatus.REFUNDED) return Object.values(PaymentAttemptStatus)
  return [PaymentAttemptStatus.PENDING, PaymentAttemptStatus.REJECTED, PaymentAttemptStatus.EXPIRED]
}

/** "NEWLAND_N950__N950NCB123456789" → "NEWLAND N950" and its serial, for people. */
export function describeTerminal(id: string) {
  const [model = id, serial = ''] = id.split('__')
  return { model: model.replace(/_/g, ' '), serial }
}

/** The card machine charges an order that is neither cancelled nor paid. */
export function assertChargeable(order: Pick<Order, 'status' | 'paymentStatus'>) {
  if (order.status === OrderStatus.CANCELLED) {
    throw new AppException('Este pedido foi cancelado.', 409, 'E_NOT_PAYABLE')
  }
  if (order.paymentStatus === PaymentStatus.PAID) {
    throw new AppException('Este pedido já está pago.', 409, 'E_NOT_PAYABLE')
  }
}

/**
 * The machine to charge, among the ones the order may use (the store's own,
 * or the ones lent to the order's partner, ADR 0024): the one asked for, or
 * the only one. 422 `E_NO_TERMINAL` says what is missing.
 */
export function pickTerminal<T extends { terminalId: string }>(
  terminals: T[],
  asked: string | undefined,
  forPartner: boolean
): T {
  const terminal = asked
    ? terminals.find((candidate) => candidate.terminalId === asked)
    : terminals.length === 1
      ? terminals[0]
      : undefined
  if (terminal) return terminal
  throw new AppException(
    terminals.length === 0
      ? forPartner
        ? 'Nenhuma maquininha emprestada a este parceiro. Peça para a loja liberar uma.'
        : 'Nenhuma maquininha ativa nesta loja. Ative uma em Configurações > Pagamentos.'
      : asked
        ? 'Esta maquininha não cobra este pedido.'
        : 'Escolha a maquininha.',
    422,
    'E_NO_TERMINAL'
  )
}
