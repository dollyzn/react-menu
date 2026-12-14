import type { OrderLineInput } from './orders.ts';

/**
 * Discounts (ADR 0029): promotions the menu applies by itself, coupons
 * typed at checkout or at the POS, and discounts given by hand.
 */

/** percent: a percentage; amount: R$ (off each unit for promotions, off the order otherwise). */
export type DiscountType = 'percent' | 'amount';

/** price: a price off each unit; bundle: "Leve N, pague M" (of every N units, N − M go free, the cheapest). */
export type PromotionKind = 'price' | 'bundle';

/** On the panel's lists: paused wins, then ended (past its last day), then not started yet. */
export type DiscountStatus = 'active' | 'scheduled' | 'paused' | 'ended';

/** `GET /stores/:id/promotions` (managers; paginated, `name` search, `status`, `?facets=1`). */
export type Promotion = {
  id: string;
  name: string;
  kind: PromotionKind;
  /** Price promotions: percent (20 = 20%) or R$ off each unit (a bundle keeps 0%). */
  discountType: DiscountType;
  value: number;
  /** Bundles: leve `buyQuantity`, pague `payQuantity` (null on price promotions). */
  buyQuantity: number | null;
  payQuantity: number | null;
  /** 0 = Sunday … 6 = Saturday; null: every day. */
  weekdays: number[] | null;
  /** "HH:mm", end excluded; both null: all day. */
  startTime: string | null;
  endTime: string | null;
  /** Business dates "YYYY-MM-DD", both included; null: open on that side. */
  startsOn: string | null;
  endsOn: string | null;
  paused: boolean;
  status: DiscountStatus;
  /** Lowering prices right now (inside its days and hours). */
  running: boolean;
  /** "-20%", "-R$ 2,00", "Leve 3, pague 2". */
  label: string;
  /** Items it names, with the price it gives them (a bundle: their price). */
  items: { id: string; name: string; price: number; promotedPrice: number }[];
  /** Whole categories it covers. */
  categories: { id: number; name: string }[];
  createdAt: string;
  updatedAt: string;
};

/** `POST /promotions`, `PUT /promotions/:id` (the whole rule). */
export type PromotionInput = {
  name: string;
  /** Left out: price. */
  kind?: PromotionKind;
  /** Price promotions only. */
  discountType?: DiscountType;
  value?: number;
  /** Bundles only: leve (2–20), pague (at least 1, fewer than leve). */
  buyQuantity?: number | null;
  payQuantity?: number | null;
  weekdays: number[] | null;
  startTime: string | null;
  endTime: string | null;
  startsOn: string | null;
  endsOn: string | null;
  itemIds: string[];
  categoryIds: number[];
};

/** `GET /stores/:id/coupons` (managers; paginated, `code` search, `status`, `?facets=1`). */
export type Coupon = {
  id: string;
  /** In capitals. */
  code: string;
  description: string | null;
  discountType: DiscountType;
  value: number;
  /** Percent coupons: the most they take off. */
  maxDiscount: number | null;
  minSubtotal: number | null;
  startsOn: string | null;
  endsOn: string | null;
  /** Orders not cancelled; null: no limit. */
  usageLimit: number | null;
  /** Per phone; null: no limit. */
  perCustomerLimit: number | null;
  /** Only for a phone with no order at the store yet. */
  firstOrderOnly: boolean;
  /** Only some items and categories, counted on their lines (none left: it covers nothing). */
  scoped: boolean;
  items: { id: string; name: string }[];
  categories: { id: number; name: string }[];
  paused: boolean;
  status: DiscountStatus;
  /** Orders not cancelled that used it. */
  uses: number;
  /** What it took off those orders. */
  discountTotal: number;
  createdAt: string;
  updatedAt: string;
};

/** `POST /coupons`, `PUT /coupons/:id` (any case: kept in capitals). */
export type CouponInput = Pick<
  Coupon,
  | 'code'
  | 'description'
  | 'discountType'
  | 'value'
  | 'maxDiscount'
  | 'minSubtotal'
  | 'startsOn'
  | 'endsOn'
  | 'usageLimit'
  | 'perCustomerLimit'
  | 'firstOrderOnly'
> & {
  /** Only these (both empty or left out: the whole order). */
  itemIds?: string[];
  categoryIds?: number[];
};

/** A discount given by hand: at the POS or on the board. Attendants up to `Store.attendantDiscountLimit`. */
export type ManualDiscountInput = {
  type: DiscountType;
  value: number;
  reason?: string;
};

/** What a coupon gives, as the checkout and the POS show it (and recompute while the bag changes). */
export type CouponTerms = Pick<
  Coupon,
  'code' | 'description' | 'discountType' | 'value' | 'maxDiscount' | 'minSubtotal'
> & {
  /** Only these items and categories when `scoped`; the minimum counts the whole order. */
  scoped: boolean;
  itemIds: string[];
  categoryIds: number[];
};

/**
 * `POST /public/menu/:slug/quote` and `POST /stores/:id/orders/quote`: an
 * order's money before it is placed, priced as the order will be. A coupon
 * that doesn't apply is a 422 with its reason (`E_COUPON_*`;
 * `E_COUPON_MIN_SUBTOTAL` carries `details.missing`).
 */
export type OrderQuote = {
  /** The items, promotions applied. */
  subtotal: number;
  /** What the promotions took off (already out of `subtotal`). */
  promotionSavings: number;
  coupon: CouponTerms | null;
  couponDiscount: number;
  manualDiscount: number;
  /** What the lines' discounts by hand took off (already out of `subtotal`). */
  lineDiscount: number;
  /** Added by hand (POS), after the discounts. */
  surcharge: number;
  total: number;
};

export type PublicQuoteInput = {
  lines: OrderLineInput[];
  couponCode?: string;
  /** Per-customer coupons need it. */
  phone?: string;
};

export type PosQuoteInput = PublicQuoteInput & {
  discount?: ManualDiscountInput;
  surcharge?: ManualDiscountInput;
};

/** `PUT /stores/:id/orders/:orderId/discount` ("Dar desconto"): null takes it off. */
export type OrderDiscountInput = { discount: ManualDiscountInput | null };
