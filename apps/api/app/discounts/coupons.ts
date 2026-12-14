import type { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import DiscountType from '#enums/discount_type'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { brl, money } from '#helpers/money'
import { assertDateRange, assertDiscountValue } from '#discounts/promotions'

/**
 * Coupons (ADR 0029): a code that takes money off the order, typed by the
 * customer at checkout or by the cashier at the POS. Pure: the service
 * loads the coupon and its uses; these decide. Unit-tested in
 * `tests/unit/discount_rules.spec.ts`.
 */

export type CouponRule = {
  code: string
  discountType: DiscountType
  value: number
  /** Percent coupons: the most it takes off. */
  maxDiscount: number | null
  minSubtotal: number | null
  startsOn: string | null
  endsOn: string | null
  usageLimit: number | null
  perCustomerLimit: number | null
  firstOrderOnly: boolean
  pausedAt: DateTime | null
  /** Only these items and categories (`scoped`; a scoped coupon whose targets are gone covers nothing). */
  scoped: boolean
  itemIds: string[]
  categoryIds: number[]
}

/** What the coupon's checks need to know about this order. */
export type CouponUse = {
  now: DateTime
  /** The order's items, promotions applied. */
  subtotal: number
  /** What the coupon counts on: the lines it covers (the subtotal when it covers all). */
  eligible: number
  /** The order has a line the coupon covers (even one that came out free). */
  covers: boolean
  /** Orders not cancelled that used it, in the whole store. */
  uses: number
  /** The customer's phone (normalized), when the order has one. */
  phone: string | null
  /** With a phone: orders not cancelled of that phone that used it. */
  customerUses: number
  /** With a phone: orders not cancelled of that phone at the store, any coupon. */
  customerOrders: number
}

type CouponScope = Pick<CouponRule, 'scoped' | 'itemIds' | 'categoryIds'>
type CouponLine = { item: { id: string; categoryId: number }; total: number }

const coveredLines = (coupon: CouponScope, lines: CouponLine[]) =>
  coupon.scoped
    ? lines.filter(
        (line) =>
          coupon.itemIds.includes(line.item.id) || coupon.categoryIds.includes(line.item.categoryId)
      )
    : lines

/**
 * What the coupon counts on (`eligible`: the lines of the items or
 * categories it covers, after their promotions and discounts; the whole
 * subtotal when it covers the whole order) and whether any line is covered.
 */
export function couponBase(coupon: CouponScope, lines: CouponLine[]) {
  const covered = coveredLines(coupon, lines)
  return {
    eligible: money(covered.reduce((sum, line) => sum + line.total, 0)),
    covers: covered.length > 0,
  }
}

/** Codes are kept and compared in capitals, without spaces around. */
export const normalizeCode = (code: string) => code.trim().toUpperCase()

/** Needs the customer's phone to be checked (per customer, first order). */
export const needsPhone = (coupon: Pick<CouponRule, 'perCustomerLimit' | 'firstOrderOnly'>) =>
  coupon.perCustomerLimit !== null || coupon.firstOrderOnly

const refuse = (message: string, code: string, details?: Record<string, unknown>) =>
  new AppException(message, 422, code, details)

const day = (iso: string) => iso.split('-').reverse().slice(0, 2).join('/')

/**
 * Throws the reason a coupon can't be used on this order, in the words the
 * checkout shows. Every refusal is a 422 the customer can act on.
 */
export function assertCouponUsable(coupon: CouponRule, use: CouponUse) {
  if (coupon.pausedAt) throw refuse('Este cupom não está ativo.', 'E_COUPON_INVALID')
  const today = use.now.setZone(BUSINESS_TIMEZONE).toISODate()!
  if (coupon.startsOn && today < coupon.startsOn) {
    throw refuse(`Este cupom vale a partir de ${day(coupon.startsOn)}.`, 'E_COUPON_NOT_STARTED')
  }
  if (coupon.endsOn && today > coupon.endsOn) {
    throw refuse('Este cupom expirou.', 'E_COUPON_EXPIRED')
  }
  if (coupon.usageLimit !== null && use.uses >= coupon.usageLimit) {
    throw refuse('Este cupom já foi usado o máximo de vezes.', 'E_COUPON_EXHAUSTED')
  }
  if (coupon.scoped && !use.covers) {
    throw refuse(
      'Este cupom vale só para alguns itens, e nenhum deles está no pedido.',
      'E_COUPON_NOT_ELIGIBLE'
    )
  }
  // The minimum counts the whole order, not only the items the coupon covers.
  if (coupon.minSubtotal !== null && use.subtotal < coupon.minSubtotal) {
    throw refuse(
      `Este cupom vale para pedidos a partir de ${brl(coupon.minSubtotal)}.`,
      'E_COUPON_MIN_SUBTOTAL',
      { missing: money(coupon.minSubtotal - use.subtotal) }
    )
  }
  if (needsPhone(coupon) && !use.phone) {
    throw refuse('Informe o celular para usar este cupom.', 'E_COUPON_PHONE')
  }
  if (coupon.firstOrderOnly && use.customerOrders > 0) {
    throw refuse('Este cupom é só para a primeira compra na loja.', 'E_COUPON_FIRST_ORDER')
  }
  if (coupon.perCustomerLimit !== null && use.customerUses >= coupon.perCustomerLimit) {
    throw refuse(
      coupon.perCustomerLimit === 1
        ? 'Você já usou este cupom.'
        : `Você já usou este cupom ${coupon.perCustomerLimit} vezes.`,
      'E_COUPON_USED'
    )
  }
}

/**
 * What the coupon takes off `subtotal` (what it counts on: the lines it
 * covers, or the order): a percent up to its maximum, or a fixed amount,
 * never more than that.
 */
export function couponDiscount(
  coupon: Pick<CouponRule, 'discountType' | 'value' | 'maxDiscount'>,
  subtotal: number
) {
  const cents = Math.round(subtotal * 100)
  let off =
    coupon.discountType === DiscountType.PERCENT
      ? Math.round((cents * coupon.value) / 100)
      : Math.round(coupon.value * 100)
  if (coupon.maxDiscount !== null) off = Math.min(off, Math.round(coupon.maxDiscount * 100))
  return Math.min(off, cents) / 100
}

/** A coupon as the managers set it. */
export function assertCouponRule(rule: {
  discountType: DiscountType
  value: number
  maxDiscount: number | null
  startsOn: string | null
  endsOn: string | null
}) {
  assertDiscountValue(rule)
  if (rule.maxDiscount !== null && rule.discountType !== DiscountType.PERCENT) {
    throw refuse('O desconto máximo vale só para cupons em porcentagem.', 'E_INVALID_DISCOUNT')
  }
  assertDateRange(rule)
}
