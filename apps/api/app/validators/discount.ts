import vine from '@vinejs/vine'
import DiscountType from '#enums/discount_type'
import PromotionKind from '#enums/promotion_kind'
import { BUNDLE_MAX } from '#discounts/promotions'

/**
 * Promotions, coupons and manual discounts (ADR 0029). The rules that tie
 * fields together (percent up to 100, hours and dates in order) are the
 * pure `assertPromotionRule` / `assertCouponRule`, so the assistant and
 * the tests get the same answers.
 */

const discountType = vine.enum(Object.values(DiscountType))
const value = vine.number().decimal([0, 2]).min(0.01).max(99999.99)
const money = vine.number().decimal([0, 2]).min(0.01).max(99999.99)
const time = vine.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const date = vine.string().regex(/^\d{4}-\d{2}-\d{2}$/)

const promotionValidator = vine.create(
  vine.object({
    name: vine.string().trim().minLength(2).maxLength(80),
    /** price (default): `discountType`/`value` off each unit; bundle: leve `buyQuantity`, pague `payQuantity`. */
    kind: vine.enum(Object.values(PromotionKind)).optional(),
    discountType: discountType.clone().optional(),
    value: value.clone().optional(),
    buyQuantity: vine.number().withoutDecimals().min(2).max(BUNDLE_MAX).nullable().optional(),
    payQuantity: vine.number().withoutDecimals().min(1).max(BUNDLE_MAX).nullable().optional(),
    /** 0 = Sunday … 6 = Saturday; null: every day. */
    weekdays: vine
      .array(vine.number().withoutDecimals().min(0).max(6))
      .distinct()
      .maxLength(7)
      .nullable(),
    startTime: time.clone().nullable(),
    endTime: time.clone().nullable(),
    startsOn: date.clone().nullable(),
    endsOn: date.clone().nullable(),
    itemIds: vine.array(vine.string().uuid()).distinct().maxLength(500),
    categoryIds: vine.array(vine.number().withoutDecimals().min(1)).distinct().maxLength(200),
  })
)

const pausedValidator = vine.create(vine.object({ paused: vine.boolean() }))

/** Letters, digits, "-" and "_", 3 to 30, kept in capitals. */
const code = vine
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9_-]{3,30}$/)

const couponValidator = vine.create(
  vine.object({
    code,
    description: vine.string().trim().maxLength(200).nullable(),
    discountType,
    value,
    maxDiscount: money.clone().nullable(),
    minSubtotal: money.clone().nullable(),
    startsOn: date.clone().nullable(),
    endsOn: date.clone().nullable(),
    usageLimit: vine.number().withoutDecimals().min(1).max(100000).nullable(),
    perCustomerLimit: vine.number().withoutDecimals().min(1).max(100).nullable(),
    firstOrderOnly: vine.boolean(),
    /** Only these items and categories (both empty or left out: the whole order). */
    itemIds: vine.array(vine.string().uuid()).distinct().maxLength(500).optional(),
    categoryIds: vine
      .array(vine.number().withoutDecimals().min(1))
      .distinct()
      .maxLength(200)
      .optional(),
  })
)

/** A coupon typed at checkout or at the POS: any case, spaces around ignored. */
const couponCode = vine.string().trim().toUpperCase().maxLength(30)

/** A discount by hand (POS ticket, board): percent of the order or R$. */
const manualDiscount = vine.object({
  type: discountType,
  value,
  reason: vine.string().trim().maxLength(120).optional(),
})

const orderDiscountValidator = vine.create(
  vine.object({
    /** null takes the discount off. */
    discount: manualDiscount.clone().nullable(),
  })
)

/** "Adicionar valor" on the board: R$ or a percent of the subtotal; null takes it off. */
const orderSurchargeValidator = vine.create(
  vine.object({
    surcharge: manualDiscount.clone().nullable(),
  })
)

export {
  promotionValidator,
  pausedValidator,
  couponValidator,
  couponCode,
  manualDiscount,
  orderDiscountValidator,
  orderSurchargeValidator,
}
