import type { SortSpec } from '#helpers/query_string_parser'

/** A promotion's or coupon's state on the panel's lists (ADR 0029). */
export type DiscountStatus = 'active' | 'scheduled' | 'paused' | 'ended'

export const DISCOUNT_STATUSES: DiscountStatus[] = ['active', 'scheduled', 'paused', 'ended']

export type DiscountListOptions = {
  page?: number
  perPage?: number
  sort?: SortSpec
  filters?: { search?: string | string[]; status?: string | string[] }
}
