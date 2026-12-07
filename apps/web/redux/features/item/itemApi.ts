import type { BulkUpdateChange } from "@react-menu/contracts";
import type { BulkDeleteResult } from "@/types/request";
import { baseApi } from "@/redux/api/baseApi";
import {
  buildStoreListUrl,
  type StoreScopedListArg,
} from "@/redux/api/listQueryParams";
import type { PaginatedList } from "@/types/paginated-list";
import { catalogTags, itemAddonsTag, itemsTag } from "@/redux/features/catalog/catalogTags";

/**
 * What an item change refreshes: every catalog list (categories and choice
 * groups count items), the menu, and the item's own add-on list.
 */
const itemChangedTags = (storeId: string, itemId?: string) => [
  ...catalogTags(storeId),
  ...(itemId ? [itemAddonsTag(itemId)] : []),
];

export const itemApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getItemsByStoreId: build.query<PaginatedList<Item>, StoreScopedListArg>({
      query: (arg) =>
        buildStoreListUrl(arg.storeId, "items", {
          facets: arg.facets,
          filters: arg.filters,
          pagination: arg.pagination,
          sort: arg.sort,
        }),
      providesTags: (_res, _err, arg) => [itemsTag(arg.storeId)],
    }),

    getItemsByCategoryId: build.query<
      Item[],
      { storeId: string; categoryId: number }
    >({
      query: ({ storeId, categoryId }) =>
        `stores/${storeId}/categories/${categoryId}/items`,
      // Store-wide: an item moved to another category leaves this list too.
      providesTags: (_res, _err, arg) => [itemsTag(arg.storeId)],
    }),

    createItem: build.mutation<
      Item,
      {
        storeId: string;
        categoryId: number;
        data: Partial<Item & { addonIds?: string[]; optionGroupIds?: string[] }>;
      }
    >({
      query: ({ storeId, categoryId, data }) => ({
        url: `stores/${storeId}/categories/${categoryId}/items`,
        method: "POST",
        body: data,
      }),
      invalidatesTags: (_res, _err, arg) => itemChangedTags(arg.storeId),
    }),

    updateItem: build.mutation<
      Item,
      {
        storeId: string;
        itemId: string;
        data: Partial<Item & { addonIds?: string[]; optionGroupIds?: string[] }>;
      }
    >({
      query: ({ storeId, itemId, data }) => ({
        url: `stores/${storeId}/items/${itemId}`,
        method: "PUT",
        body: data,
      }),
      invalidatesTags: (_res, _err, arg) => itemChangedTags(arg.storeId, arg.itemId),
    }),

    /**
     * The item's photo (multipart). The form sends it already resized to
     * WebP (`lib/image-compress.ts`); the API stores it and deletes the old one.
     */
    uploadItemPhoto: build.mutation<Item, { storeId: string; itemId: string; photo: Blob }>({
      query: ({ storeId, itemId, photo }) => {
        const body = new FormData();
        body.append("photo", photo, `foto.${photo.type === "image/webp" ? "webp" : "jpg"}`);
        return { url: `stores/${storeId}/items/${itemId}/photo`, method: "PUT", body };
      },
      // The form says what went wrong (the item itself was saved).
      extraOptions: { quiet: true },
      invalidatesTags: (_res, _err, arg) => itemChangedTags(arg.storeId, arg.itemId),
    }),

    removeItemPhoto: build.mutation<Item, { storeId: string; itemId: string }>({
      query: ({ storeId, itemId }) => ({ url: `stores/${storeId}/items/${itemId}/photo`, method: "DELETE" }),
      extraOptions: { quiet: true },
      invalidatesTags: (_res, _err, arg) => itemChangedTags(arg.storeId, arg.itemId),
    }),

    deleteItemByStoreId: build.mutation<void, { storeId: string; itemId: string }>({
      query: ({ storeId, itemId }) => ({
        url: `stores/${storeId}/items/${itemId}`,
        method: "DELETE",
      }),
      invalidatesTags: (_res, _err, arg) => itemChangedTags(arg.storeId),
    }),

    /** All or nothing; a 409 (rows changed meanwhile) refetches the list too. */
    bulkUpdateItemsByStoreId: build.mutation<
      { updated: number },
      { storeId: string; changes: BulkUpdateChange[] }
    >({
      query: ({ storeId, changes }) => ({
        url: `stores/${storeId}/items/bulk-update`,
        method: "POST",
        body: { changes },
      }),
      // The dialog explains a conflict itself.
      extraOptions: { quiet: true },
      invalidatesTags: (_res, _err, arg) => itemChangedTags(arg.storeId),
    }),
    bulkDeleteItemsByStoreId: build.mutation<
      BulkDeleteResult<Item>,
      { storeId: string; ids: string[] }
    >({
      query: ({ storeId, ids }) => ({
        url: `stores/${storeId}/items/bulk-delete`,
        method: "POST",
        body: { ids },
      }),
      invalidatesTags: (_res, _err, arg) => itemChangedTags(arg.storeId),
    }),

    /** Persists the full item order of a category. */
    reorderItems: build.mutation<
      void,
      { storeId: string; categoryId: number; ids: string[] }
    >({
      query: ({ storeId, categoryId, ids }) => ({
        url: `stores/${storeId}/categories/${categoryId}/items/order`,
        method: "PUT",
        body: { ids },
      }),
      invalidatesTags: (_res, _err, arg) => itemChangedTags(arg.storeId),
    }),
  }),
});

export const {
  useGetItemsByStoreIdQuery,
  useGetItemsByCategoryIdQuery,
  useLazyGetItemsByCategoryIdQuery,
  useCreateItemMutation,
  useUpdateItemMutation,
  useUploadItemPhotoMutation,
  useRemoveItemPhotoMutation,
  useDeleteItemByStoreIdMutation,
  useBulkDeleteItemsByStoreIdMutation,
  useBulkUpdateItemsByStoreIdMutation,
  useReorderItemsMutation,
} = itemApi;
