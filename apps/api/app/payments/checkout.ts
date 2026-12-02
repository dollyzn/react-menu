import AppException from '#exceptions/app_exception'
import OrderStatus from '#enums/order_status'
import PaymentStatus from '#enums/payment_status'
import type Order from '#models/order'
import type Store from '#models/store'
import { addMoney, cardFee, cardTypeOf } from '#payments/card_fee'

/**
 * Checks of a payment that need nothing but the order and the store: pure,
 * they throw the error the screen shows. `PaymentService.pay` and
 * `PointService.charge` run them before asking the gateway.
 */

/** Paid on its tracking page only while it waits for the payment. */
export function assertAwaitingPayment(order: Pick<Order, 'status' | 'paymentStatus'>) {
  if (order.status !== OrderStatus.PENDING_PAYMENT || order.paymentStatus === PaymentStatus.PAID) {
    throw new AppException('Este pedido não está aguardando pagamento.', 409, 'E_NOT_PAYABLE')
  }
}

/** The store's installment limit, online (`maxInstallments`) or on the card machine. */
export function assertInstallments(installments: number, max: number, where: 'online' | 'machine') {
  if (installments <= max) return
  const suffix = where === 'machine' ? ' na maquininha' : ''
  throw new AppException(
    max === 1
      ? where === 'machine'
        ? 'Esta loja cobra só à vista na maquininha.'
        : 'Esta loja aceita cartão só à vista.'
      : `Esta loja parcela em até ${max}x${suffix}.`,
    422
  )
}

/**
 * What a card or Pix charge takes: the order's total plus, for a card, the
 * fee the store passes on (by the card form's type). With a fee, the total
 * the customer saw is required: a page that never showed it (loaded before
 * the store turned the fee on) must not charge it; a different one is
 * refused (409 `E_AMOUNT_CHANGED`).
 */
export function chargeFor(
  store: Store,
  total: number,
  input: { card: boolean; paymentTypeId?: string; amount?: number }
) {
  const fee = input.card ? cardFee(store, total, cardTypeOf(input.paymentTypeId)) : 0
  const charged = addMoney(total, fee)
  const unseen = fee > 0 && input.amount === undefined
  if (unseen || (input.amount !== undefined && Math.abs(input.amount - charged) > 0.005)) {
    throw new AppException(
      'O valor a pagar mudou. Confira o novo total e tente de novo.',
      409,
      'E_AMOUNT_CHANGED'
    )
  }
  return { fee, charged }
}
