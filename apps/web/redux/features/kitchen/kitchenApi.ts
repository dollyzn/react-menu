import { baseApi } from "@/redux/api/baseApi";
import type { ProductionBatch } from "@react-menu/contracts";
import { kitchenTag, ordersTag } from "@/redux/features/order/orderTags";

/** The kitchen display: what to make next, and units made (or undone). */
export const kitchenApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getKitchenQueue: build.query<ProductionBatch[], string>({
      query: (storeId) => `stores/${storeId}/kitchen/queue`,
      providesTags: (_res, _err, storeId) => [kitchenTag(storeId)],
    }),

    /** Marks units as made; negative quantities undo. */
    prepareUnits: build.mutation<void, { storeId: string; units: { lineId: number; quantity: number }[] }>({
      query: ({ storeId, units }) => ({ url: `stores/${storeId}/kitchen/prepare`, method: "POST", body: { units } }),
      invalidatesTags: (_res, _err, { storeId }) => [kitchenTag(storeId), ordersTag(storeId)],
    }),
  }),
});

export const { useGetKitchenQueueQuery, usePrepareUnitsMutation } = kitchenApi;
