import type { BulkDeleteResult } from "@/types/request";
import { baseApi } from "@/redux/api/baseApi";
import {
  buildStoreListUrl,
  type StoreScopedListArg,
} from "@/redux/api/listQueryParams";
import type { PaginatedList } from "@/types/paginated-list";
import { catalogTags, categoriesTag } from "@/redux/features/catalog/catalogTags";
import { storeTag } from "@/redux/features/store/storeTags";

export const categoryApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getCategoriesByStoreId: build.query<
      PaginatedList<Category>,
      StoreScopedListArg
    >({
      query: (arg) =>
        buildStoreListUrl(arg.storeId, "categories", {
          filters: arg.filters,
          pagination: arg.pagination,
          sort: arg.sort,
        }),
      providesTags: (_res, _err, arg) => [categoriesTag(arg.storeId)],
    }),

    createCategory: build.mutation<
      Category,
      { storeId: string; data: Partial<Category> }
    >({
      query: ({ storeId, data }) => ({
        url: `stores/${storeId}/categories`,
        method: "POST",
        body: data,
      }),
      invalidatesTags: (_res, _err, { storeId }) => [...catalogTags(storeId), storeTag(storeId)],
    }),

    updateCategory: build.mutation<
      Category,
      { storeId: string; categoryId: number; data: Partial<Category> }
    >({
      query: ({ storeId, categoryId, data }) => ({
        url: `stores/${storeId}/categories/${categoryId}`,
        method: "PUT",
        body: data,
      }),
      invalidatesTags: (_res, _err, arg) => catalogTags(arg.storeId),
    }),

    /** Persists the full category order (ids in their new positions). */
    reorderCategories: build.mutation<void, { storeId: string; ids: number[] }>({
      query: ({ storeId, ids }) => ({
        url: `stores/${storeId}/categories/order`,
        method: "PUT",
        body: { ids },
      }),
      invalidatesTags: (_res, _err, arg) => catalogTags(arg.storeId),
    }),

    deleteCategory: build.mutation<
      void,
      { storeId: string; categoryId: number }
    >({
      query: ({ storeId, categoryId }) => ({
        url: `stores/${storeId}/categories/${categoryId}`,
        method: "DELETE",
      }),
      invalidatesTags: (_res, _err, arg) => catalogTags(arg.storeId),
    }),

    bulkDeleteCategories: build.mutation<
      BulkDeleteResult<Category>,
      { storeId: string; ids: number[] }
    >({
      query: ({ storeId, ids }) => ({
        url: `stores/${storeId}/categories/bulk-delete`,
        method: "POST",
        body: { ids },
      }),
      invalidatesTags: (_res, _err, arg) => catalogTags(arg.storeId),
    }),
  }),
});

export const {
  useGetCategoriesByStoreIdQuery,
  useCreateCategoryMutation,
  useUpdateCategoryMutation,
  useReorderCategoriesMutation,
  useDeleteCategoryMutation,
  useBulkDeleteCategoriesMutation,
} = categoryApi;
