import type { OptionGroup } from "@react-menu/contracts";
import { baseApi } from "@/redux/api/baseApi";
import { buildStoreListUrl, type StoreScopedListArg } from "@/redux/api/listQueryParams";
import type { PaginatedList } from "@/types/paginated-list";
import { catalogTags, optionGroupsTag } from "@/redux/features/catalog/catalogTags";

export type OptionGroupInput = {
  name: string;
  minChoices: number;
  maxChoices: number;
  /** The same option may be picked more than once. */
  allowRepeat: boolean;
  /** Price by pick order (the last repeats), instead of the options' prices; null = per option. */
  pickPrices: number[] | null;
  /** A word of the item's name the pick replaces in the kitchen and the orders ("Queijo"); null = none. */
  replacesInName: string | null;
  /** The pick goes at the end of the item's name in the kitchen and the orders. */
  appendsToName: boolean;
  /** The options (store add-ons), in display order; price null = the add-on's own. */
  options: { addonId: string; price: number | null }[];
};

/** Choice groups of a store ("Escolha o queijo"); items attach them with optionGroupIds. */
export const optionGroupApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getOptionGroups: build.query<PaginatedList<OptionGroup>, StoreScopedListArg>({
      query: (arg) =>
        buildStoreListUrl(arg.storeId, "option-groups", {
          filters: arg.filters,
          pagination: arg.pagination,
          sort: arg.sort,
        }),
      providesTags: (_res, _err, arg) => [optionGroupsTag(arg.storeId)],
    }),
    createOptionGroup: build.mutation<OptionGroup, { storeId: string; data: OptionGroupInput }>({
      query: ({ storeId, data }) => ({ url: `stores/${storeId}/option-groups`, method: "POST", body: data }),
      extraOptions: { quiet: true },
      invalidatesTags: (_res, _err, { storeId }) => [optionGroupsTag(storeId)],
    }),
    updateOptionGroup: build.mutation<OptionGroup, { storeId: string; id: string; data: OptionGroupInput }>({
      query: ({ storeId, id, data }) => ({ url: `stores/${storeId}/option-groups/${id}`, method: "PUT", body: data }),
      extraOptions: { quiet: true },
      // Items show their groups' names and the menu their options: refresh them too.
      invalidatesTags: (_res, _err, { storeId }) => catalogTags(storeId),
    }),
    deleteOptionGroup: build.mutation<void, { storeId: string; id: string }>({
      query: ({ storeId, id }) => ({ url: `stores/${storeId}/option-groups/${id}`, method: "DELETE" }),
      invalidatesTags: (_res, _err, { storeId }) => catalogTags(storeId),
    }),
  }),
});

export const {
  useGetOptionGroupsQuery,
  useCreateOptionGroupMutation,
  useUpdateOptionGroupMutation,
  useDeleteOptionGroupMutation,
} = optionGroupApi;
