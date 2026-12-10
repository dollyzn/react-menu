/** How a promotion, a coupon or a manual discount takes money off (ADR 0029). */
const DiscountType = {
  /** A percentage: of the item's price (promotions) or of the order (coupons, by hand). */
  PERCENT: 'percent',
  /** A fixed amount in R$: off each unit (promotions) or off the order. */
  AMOUNT: 'amount',
} as const

type DiscountType = (typeof DiscountType)[keyof typeof DiscountType]

export default DiscountType
