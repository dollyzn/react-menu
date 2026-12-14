import AppException from '#exceptions/app_exception'
import DiscountType from '#enums/discount_type'
import { brl } from '#helpers/money'
import { assertDiscountValue } from '#discounts/promotions'

/**
 * Money the staff change by hand (ADR 0029): a discount on the order or on
 * one line (the POS before sending; the order's also on the board before
 * anything is received), and a surcharge ("adicional": packaging, a service
 * fee). Managers give any discount; attendants up to the store's
 * `attendant_discount_limit` (percent of the order before discounts), the
 * lines' and the order's together. A surcharge has no limit. Pure,
 * unit-tested in `tests/unit/discount_rules.spec.ts`.
 */

export type ManualDiscountInput = { type: DiscountType; value: number; reason?: string | null }
/** Added to the order: R$, or a percent of the subtotal. */
export type SurchargeInput = ManualDiscountInput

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

/** What a surcharge adds: a percent of `base` (the subtotal), or a fixed amount. */
export function surchargeAmount(input: Pick<SurchargeInput, 'type' | 'value'>, base: number) {
  assertDiscountValue({ discountType: input.type, value: input.value })
  const added =
    input.type === DiscountType.PERCENT
      ? Math.round((Math.max(0, cents(base)) * input.value) / 100)
      : cents(input.value)
  return added / 100
}

/**
 * Discounts on lines (the POS, `discounts[i]` for `lines[i]`): each takes
 * off its line's total, never more than it, and the line keeps what it
 * sold for (`total`) and what was taken off (`discount`).
 */
export function withLineDiscounts<L extends { total: number }>(
  lines: L[],
  discounts: (ManualDiscountInput | null | undefined)[]
) {
  return lines.map((line, index) => {
    const input = discounts[index]
    const discount = input ? manualDiscountAmount(input, line.total) : 0
    return {
      ...line,
      total: (cents(line.total) - cents(discount)) / 100,
      discount,
      discountReason: discount > 0 ? input?.reason?.trim() || null : null,
    }
  })
}

/**
 * Attendants give up to `limitPercent` of the subtotal by hand; a manager
 * any amount. `amount`: everything given by hand (the lines' and the
 * order's), `subtotal`: the order before them. 403 with the limit in R$,
 * so the cashier knows what is allowed.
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
 * off what is left (never below zero), then the surcharge on top.
 */
export function orderTotals(
  subtotal: number,
  couponDiscount: number,
  manualDiscount: number,
  surcharge = 0
) {
  const coupon = Math.min(cents(couponDiscount), cents(subtotal))
  const manual = Math.min(cents(manualDiscount), cents(subtotal) - coupon)
  const added = Math.max(0, cents(surcharge))
  return {
    subtotal,
    couponDiscount: coupon / 100,
    manualDiscount: manual / 100,
    surcharge: added / 100,
    total: (cents(subtotal) - coupon - manual + added) / 100,
  }
}
