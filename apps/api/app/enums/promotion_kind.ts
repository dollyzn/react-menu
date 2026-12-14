/** What a promotion does (ADR 0029). */
const PromotionKind = {
  /** A price off each unit (`discount_type`/`value`). */
  PRICE: 'price',
  /** "Leve N, pague M": of every N units, N − M go free (the cheapest). */
  BUNDLE: 'bundle',
} as const

type PromotionKind = (typeof PromotionKind)[keyof typeof PromotionKind]

export default PromotionKind
