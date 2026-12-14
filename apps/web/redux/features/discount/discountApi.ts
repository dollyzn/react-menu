import { baseApi } from "@/redux/api/baseApi";
import { buildStoreListUrl, type StoreScopedListArg } from "@/redux/api/listQueryParams";
import { publicMenuTag } from "@/redux/features/catalog/catalogTags";
import { kitchenTag, orderTag, ordersTag, payLaterTag } from "@/redux/features/order/orderTags";
import type { PaginatedList } from "@/types/paginated-list";
import type {
  Coupon,
  CouponInput,
  ManualDiscountInput,
  Order,
  OrderQuote,
  PosQuoteInput,
  Promotion,
  PromotionInput,
  PublicQuoteInput,
} from "@react-menu/contracts";

/** The store's promotions (the panel's table). */
export const promotionsTag = (storeId: string) => ({ type: "Discount" as const, id: `promotions-${storeId}` });
/** The store's coupons (the panel's table). */
export const couponsTag = (storeId: string) => ({ type: "Discount" as const, id: `coupons-${storeId}` });

/** A promotion changes prices: the menu (customers, POS) reads them again. */
const afterPromotion = (storeId: string) => [promotionsTag(storeId), publicMenuTag];

/**
 * Discounts (ADR 0029): the managers' promotions and coupons, and the
 * quotes the checkout and the POS ask before placing an order. Quotes are
 * queries sent as POST (the lines are the body), asked again whenever the
 * bag, the code or the discount change; they change nothing, so they don't
 * hold navigation (`background`), and a coupon that doesn't apply answers
 * 422 with its reason, which the screen shows (`quiet`).
 */
export const discountApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getPromotions: build.query<PaginatedList<Promotion>, StoreScopedListArg>({
      query: ({ storeId, ...rest }) => buildStoreListUrl(storeId, "promotions", rest),
      providesTags: (_res, _err, { storeId }) => [promotionsTag(storeId)],
    }),
    createPromotion: build.mutation<Promotion, { storeId: string; input: PromotionInput }>({
      query: ({ storeId, input }) => ({ url: `stores/${storeId}/promotions`, method: "POST", body: input }),
      invalidatesTags: (_res, _err, { storeId }) => afterPromotion(storeId),
    }),
    updatePromotion: build.mutation<Promotion, { storeId: string; promotionId: string; input: PromotionInput }>({
      query: ({ storeId, promotionId, input }) => ({
        url: `stores/${storeId}/promotions/${promotionId}`,
        method: "PUT",
        body: input,
      }),
      invalidatesTags: (_res, _err, { storeId }) => afterPromotion(storeId),
    }),
    pausePromotion: build.mutation<Promotion, { storeId: string; promotionId: string; paused: boolean }>({
      query: ({ storeId, promotionId, paused }) => ({
        url: `stores/${storeId}/promotions/${promotionId}/paused`,
        method: "PUT",
        body: { paused },
      }),
      invalidatesTags: (_res, _err, { storeId }) => afterPromotion(storeId),
    }),
    deletePromotion: build.mutation<void, { storeId: string; promotionId: string }>({
      query: ({ storeId, promotionId }) => ({ url: `stores/${storeId}/promotions/${promotionId}`, method: "DELETE" }),
      invalidatesTags: (_res, _err, { storeId }) => afterPromotion(storeId),
    }),

    getCoupons: build.query<PaginatedList<Coupon>, StoreScopedListArg>({
      query: ({ storeId, ...rest }) => buildStoreListUrl(storeId, "coupons", rest),
      providesTags: (_res, _err, { storeId }) => [couponsTag(storeId)],
    }),
    createCoupon: build.mutation<Coupon, { storeId: string; input: CouponInput }>({
      query: ({ storeId, input }) => ({ url: `stores/${storeId}/coupons`, method: "POST", body: input }),
      invalidatesTags: (_res, _err, { storeId }) => [couponsTag(storeId)],
    }),
    updateCoupon: build.mutation<Coupon, { storeId: string; couponId: string; input: CouponInput }>({
      query: ({ storeId, couponId, input }) => ({
        url: `stores/${storeId}/coupons/${couponId}`,
        method: "PUT",
        body: input,
      }),
      invalidatesTags: (_res, _err, { storeId }) => [couponsTag(storeId)],
    }),
    pauseCoupon: build.mutation<Coupon, { storeId: string; couponId: string; paused: boolean }>({
      query: ({ storeId, couponId, paused }) => ({
        url: `stores/${storeId}/coupons/${couponId}/paused`,
        method: "PUT",
        body: { paused },
      }),
      invalidatesTags: (_res, _err, { storeId }) => [couponsTag(storeId)],
    }),
    /** Only a coupon no order used (409 `E_COUPON_USED_IN_ORDERS` otherwise: pause it). */
    deleteCoupon: build.mutation<void, { storeId: string; couponId: string }>({
      query: ({ storeId, couponId }) => ({ url: `stores/${storeId}/coupons/${couponId}`, method: "DELETE" }),
      invalidatesTags: (_res, _err, { storeId }) => [couponsTag(storeId)],
    }),

    /** The bag's money with a coupon (checkout). Quiet: the bag says why a coupon doesn't apply. */
    quotePublicOrder: build.query<OrderQuote, { slug: string; input: PublicQuoteInput }>({
      query: ({ slug, input }) => ({ url: `public/menu/${slug}/quote`, method: "POST", body: input }),
      extraOptions: { quiet: true, background: true },
      providesTags: [publicMenuTag],
      keepUnusedDataFor: 30,
    }),
    /** The ticket's money with a coupon and/or a manual discount (POS). Quiet like the checkout's. */
    quotePosOrder: build.query<OrderQuote, { storeId: string; input: PosQuoteInput }>({
      query: ({ storeId, input }) => ({ url: `stores/${storeId}/orders/quote`, method: "POST", body: input }),
      extraOptions: { quiet: true, background: true },
      providesTags: [publicMenuTag],
      keepUnusedDataFor: 30,
    }),
    /** "Dar desconto" on an unpaid counter order; null takes it off. A free order goes to the kitchen. */
    setOrderDiscount: build.mutation<
      Order,
      { storeId: string; orderId: string; discount: ManualDiscountInput | null }
    >({
      query: ({ storeId, orderId, discount }) => ({
        url: `stores/${storeId}/orders/${orderId}/discount`,
        method: "PUT",
        body: { discount },
      }),
      // The dialog shows the refusal (the attendant's limit, a payment meanwhile).
      extraOptions: { quiet: true },
      invalidatesTags: (_res, _err, { storeId, orderId }) => [
        ordersTag(storeId),
        orderTag(orderId),
        payLaterTag(storeId),
        kitchenTag(storeId),
      ],
    }),
    /** "Adicionar valor" on an unpaid counter order (packaging, a service fee); null takes it off. */
    setOrderSurcharge: build.mutation<
      Order,
      { storeId: string; orderId: string; surcharge: ManualDiscountInput | null }
    >({
      query: ({ storeId, orderId, surcharge }) => ({
        url: `stores/${storeId}/orders/${orderId}/surcharge`,
        method: "PUT",
        body: { surcharge },
      }),
      // The dialog shows the refusal (a payment meanwhile).
      extraOptions: { quiet: true },
      invalidatesTags: (_res, _err, { storeId, orderId }) => [
        ordersTag(storeId),
        orderTag(orderId),
        payLaterTag(storeId),
      ],
    }),
  }),
});

export const {
  useGetPromotionsQuery,
  useCreatePromotionMutation,
  useUpdatePromotionMutation,
  usePausePromotionMutation,
  useDeletePromotionMutation,
  useGetCouponsQuery,
  useCreateCouponMutation,
  useUpdateCouponMutation,
  usePauseCouponMutation,
  useDeleteCouponMutation,
  useQuotePublicOrderQuery,
  useQuotePosOrderQuery,
  useLazyQuotePosOrderQuery,
  useSetOrderDiscountMutation,
  useSetOrderSurchargeMutation,
} = discountApi;
