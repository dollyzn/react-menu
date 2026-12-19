import type { DashboardToday, SalesReport } from "@react-menu/contracts";
import { baseApi } from "@/redux/api/baseApi";
import { ordersTag } from "@/redux/features/order/orderTags";
import { ingredientsTag } from "@/redux/features/inventory/inventoryTags";
import { storeTag } from "@/redux/features/store/storeTags";

export type ReportPeriodArg = { storeId: string; from: string; to: string };

/** Sales reports and the live overview (managers). */
export const reportApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getSalesReport: build.query<SalesReport, ReportPeriodArg>({
      query: ({ storeId, from, to }) => ({ url: `stores/${storeId}/reports/sales`, params: { from, to } }),
      keepUnusedDataFor: 30,
    }),
    // Live: realtime order events invalidate the store's Order tag.
    getDashboardToday: build.query<DashboardToday, string>({
      query: (storeId) => `stores/${storeId}/dashboard/today`,
      providesTags: (_res, _err, storeId) => [
        ordersTag(storeId),
        ingredientsTag(storeId),
        storeTag(storeId),
      ],
    }),
    // The same numbers for Pipo's news in the header (milestones, the
    // morning brief): polled, no tags, so orders don't refetch it on every screen.
    getDashboardPulse: build.query<DashboardToday, string>({
      query: (storeId) => `stores/${storeId}/dashboard/today`,
    }),
  }),
});

export const { useGetSalesReportQuery, useGetDashboardTodayQuery, useGetDashboardPulseQuery } = reportApi;
