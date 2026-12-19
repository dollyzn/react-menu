import type { BulkUpdateChange } from "@react-menu/contracts";
import type { BulkDeleteResult } from "@/types/request";
import { baseApi } from "@/redux/api/baseApi";
import {
  buildStoreListUrl,
  type StoreScopedListArg,
} from "@/redux/api/listQueryParams";
import type { PaginatedList } from "@/types/paginated-list";
import { addonsTag, catalogTags, itemAddonsTag } from "@/redux/features/catalog/catalogTags";
import { storeTag } from "@/redux/features/store/storeTags";

export const addonApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getAddonsByStoreId: build.query<PaginatedList<Addon>, StoreScopedListArg>({
      query: (arg) =>
        buildStoreListUrl(arg.storeId, "addons", {
          filters: arg.filters,
          pagination: arg.pagination,
          sort: arg.sort,
        }),
      providesTags: (_res, _err, arg) => [addonsTag(arg.storeId)],
    }),

    getAddonsByItemId: build.query<
      Addon[],
      { storeId: string; itemId: string }
    >({
      query: ({ storeId, itemId }) =>
        `stores/${storeId}/items/${itemId}/addons`,
      providesTags: (_res, _err, arg) => [addonsTag(arg.storeId), itemAddonsTag(arg.itemId)],
    }),

    createAddon: build.mutation<
      Addon,
      { storeId: string; data: Partial<Addon> }
    >({
      query: ({ storeId, data }) => ({
        url: `stores/${storeId}/addons`,
        method: "POST",
        body: data,
      }),
      // On no item yet: only the add-on list changes.
      invalidatesTags: (_res, _err, { storeId }) => [addonsTag(storeId), storeTag(storeId)],
    }),

    updateAddonByStoreId: build.mutation<
      Addon,
      { storeId: string; addonId: string; data: Partial<Addon> }
    >({
      query: ({ storeId, addonId, data }) => ({
        url: `stores/${storeId}/addons/${addonId}`,
        method: "PUT",
        body: data,
      }),
      invalidatesTags: (_res, _err, arg) => catalogTags(arg.storeId),
    }),

    /**
     * The add-on's photo (multipart), like an item's: the form sends it
     * resized to WebP; the API stores it and deletes the old one. The menu
     * and the POS show it with the options.
     */
    uploadAddonPhoto: build.mutation<Addon, { storeId: string; addonId: string; photo: Blob }>({
      query: ({ storeId, addonId, photo }) => {
        const body = new FormData();
        body.append("photo", photo, `foto.${photo.type === "image/webp" ? "webp" : "jpg"}`);
        return { url: `stores/${storeId}/addons/${addonId}/photo`, method: "PUT", body };
      },
      // The form says what went wrong (the add-on itself was saved).
      extraOptions: { quiet: true },
      invalidatesTags: (_res, _err, arg) => catalogTags(arg.storeId),
    }),

    removeAddonPhoto: build.mutation<Addon, { storeId: string; addonId: string }>({
      query: ({ storeId, addonId }) => ({ url: `stores/${storeId}/addons/${addonId}/photo`, method: "DELETE" }),
      extraOptions: { quiet: true },
      invalidatesTags: (_res, _err, arg) => catalogTags(arg.storeId),
    }),

    deleteAddonByStoreId: build.mutation<
      void,
      { storeId: string; addonId: string }
    >({
      query: ({ storeId, addonId }) => ({
        url: `stores/${storeId}/addons/${addonId}`,
        method: "DELETE",
      }),
      invalidatesTags: (_res, _err, arg) => catalogTags(arg.storeId),
    }),

    /** All or nothing; a 409 (rows changed meanwhile) refetches the list too. */
    bulkUpdateAddonsByStoreId: build.mutation<
      { updated: number },
      { storeId: string; changes: BulkUpdateChange[] }
    >({
      query: ({ storeId, changes }) => ({
        url: `stores/${storeId}/addons/bulk-update`,
        method: "POST",
        body: { changes },
      }),
      // The dialog explains a conflict itself.
      extraOptions: { quiet: true },
      invalidatesTags: (_res, _err, arg) => catalogTags(arg.storeId),
    }),
    bulkDeleteAddonsByStoreId: build.mutation<
      BulkDeleteResult<Addon>,
      { storeId: string; ids: string[] }
    >({
      query: ({ storeId, ids }) => ({
        url: `stores/${storeId}/addons/bulk-delete`,
        method: "POST",
        body: { ids },
      }),
      invalidatesTags: (_res, _err, arg) => catalogTags(arg.storeId),
    }),
  }),
});

export const {
  useGetAddonsByStoreIdQuery,
  useGetAddonsByItemIdQuery,
  useCreateAddonMutation,
  useUpdateAddonByStoreIdMutation,
  useDeleteAddonByStoreIdMutation,
  useBulkDeleteAddonsByStoreIdMutation,
  useBulkUpdateAddonsByStoreIdMutation,
  useUploadAddonPhotoMutation,
  useRemoveAddonPhotoMutation,
} = addonApi;
