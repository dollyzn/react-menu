import AppException from '#exceptions/app_exception'
import DiscountType from '#enums/discount_type'
import { brl } from '#helpers/money'
import { assertDiscountValue } from '#discounts/promotions'

/**
 * A discount the staff give by hand (ADR 0029): at the POS before sending,
 * or on the board before the order is received. Managers give any;
 * attendants up to the store's `attendant_discount_limit` (percent of the
 * order's subtotal). Pure, unit-tested in `tests/unit/discount_rules.spec.ts`.
 */

export type ManualDiscountInput = { type: DiscountType; value: number; reason?: string | null }

/** Money and cents with no floating point leftovers. */
const cents = (value: number) => Math.round(value * 100)

/** What a manual discount takes off `base` (what is left after the coupon), never more than it. */
export function manualDiscountAmount(
  input: Pick<ManualDiscountInput, 'type' | 'value'>,
  base: number
) {
  assertDiscountValue({ discountType: input.type, value: input.value })
  const off =
    input.type === DiscountType.PERCENT
      ? Math.round((cents(base) * input.value) / 100)
      : cents(input.value)
  return Math.min(off, Math.max(0, cents(base))) / 100
}

/**
 * Attendants give up to `limitPercent` of the subtotal by hand; a manager
 * any amount. 403 with the limit in R$, so the cashier knows what is allowed.
 */
export function assertManualDiscountAllowed(input: {
  amount: number
  subtotal: number
  manager: boolean
  limitPercent: number
}) {
  if (input.manager || input.amount <= 0) return
  const allowed = Math.floor(cents(input.subtotal) * input.limitPercent) / 10000
  if (input.amount <= allowed + 0.005) return
  throw new AppException(
    input.limitPercent === 0
      ? 'Só gerentes podem dar desconto nesta loja.'
      : `Atendentes podem dar até ${input.limitPercent}% de desconto (${brl(allowed)} neste pedido). Peça a um gerente.`,
    403,
    'E_DISCOUNT_LIMIT'
  )
}

/**
 * An order's totals: the coupon off the subtotal, then the manual discount
 * off what is left. Never below zero.
 */
export function orderTotals(subtotal: number, couponDiscount: number, manualDiscount: number) {
  const coupon = Math.min(cents(couponDiscount), cents(subtotal))
  const manual = Math.min(cents(manualDiscount), cents(subtotal) - coupon)
  return {
    subtotal,
    couponDiscount: coupon / 100,
    manualDiscount: manual / 100,
    total: (cents(subtotal) - coupon - manual) / 100,
  }
}
