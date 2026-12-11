import { baseApi } from "@/redux/api/baseApi";
import type {
  Ingredient,
  IngredientBadge,
  IngredientIconColor,
  IngredientUnit,
  StockMovement,
} from "@react-menu/contracts";
import { buildStoreListUrl, type StoreScopedListArg } from "@/redux/api/listQueryParams";
import type { PaginatedList } from "@/types/paginated-list";
import { ingredientsTag, movementsTag, recipesTag, recipeTag, type RecipeOwner } from "./inventoryTags";

export type IngredientInput = {
  name: string;
  unit: IngredientUnit;
  /** The badge's parts; null = automatic from the name (follows renames). */
  icon?: string | null;
  iconColor?: IngredientIconColor | null;
  /** false = no tag. */
  iconLabel?: string | false | null;
  minStock?: number;
  stockQuantity?: number;
};
type RecipeLine = { ingredientId: number; quantity: number };
const recipeUrl = (storeId: string, owner: RecipeOwner) =>
  `stores/${storeId}/${owner.kind === "item" ? "items" : "addons"}/${owner.id}/recipe`;

export const inventoryApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    /** Paginated; filters: `name`, `unit`, `stock` (`low` | `ok`). */
    getIngredients: build.query<PaginatedList<Ingredient>, StoreScopedListArg>({
      query: ({ storeId, filters, pagination, sort, facets }) =>
        buildStoreListUrl(storeId, "ingredients", { filters, pagination, sort, facets }),
      providesTags: (_res, _err, { storeId }) => [ingredientsTag(storeId)],
    }),
    /** The automatic badge for a name (the form's preview). */
    getIngredientBadge: build.query<IngredientBadge, { storeId: string; name: string }>({
      query: ({ storeId, name }) => ({ url: `stores/${storeId}/ingredients/badge`, params: { name } }),
      keepUnusedDataFor: 300,
      extraOptions: { quiet: true },
    }),
    createIngredient: build.mutation<Ingredient, { storeId: string; data: IngredientInput }>({
      query: ({ storeId, data }) => ({ url: `stores/${storeId}/ingredients`, method: "POST", body: data }),
      invalidatesTags: (_res, _err, { storeId }) => [ingredientsTag(storeId)],
    }),
    updateIngredient: build.mutation<
      Ingredient,
      { storeId: string; id: number; data: Partial<Omit<IngredientInput, "stockQuantity">> }
    >({
      query: ({ storeId, id, data }) => ({ url: `stores/${storeId}/ingredients/${id}`, method: "PUT", body: data }),
      // Recipes list it with its name and unit.
      invalidatesTags: (_res, _err, { storeId }) => [ingredientsTag(storeId), recipesTag(storeId)],
    }),
    deleteIngredient: build.mutation<void, { storeId: string; id: number }>({
      query: ({ storeId, id }) => ({ url: `stores/${storeId}/ingredients/${id}`, method: "DELETE" }),
      // It leaves every recipe that used it.
      invalidatesTags: (_res, _err, { storeId }) => [ingredientsTag(storeId), recipesTag(storeId)],
    }),
    getStockMovements: build.query<StockMovement[], { storeId: string; id: number }>({
      query: ({ storeId, id }) => `stores/${storeId}/ingredients/${id}/movements`,
      // The store's tag too: consumptions, reversals and Pipo's entries
      // (`stock.changed`) reach an open history.
      providesTags: (_res, _err, { storeId, id }) => [movementsTag(id), ingredientsTag(storeId)],
    }),
    recordStockMovement: build.mutation<
      Ingredient,
      { storeId: string; id: number; data: { type: "purchase" | "waste" | "adjustment"; quantity: number; note?: string } }
    >({
      query: ({ storeId, id, data }) => ({ url: `stores/${storeId}/ingredients/${id}/movements`, method: "POST", body: data }),
      invalidatesTags: (_res, _err, { storeId, id }) => [ingredientsTag(storeId), movementsTag(id)],
    }),
    /** What one unit of an item or add-on takes. */
    getRecipe: build.query<Ingredient[], { storeId: string; owner: RecipeOwner }>({
      query: ({ storeId, owner }) => recipeUrl(storeId, owner),
      providesTags: (_res, _err, { storeId, owner }) => [recipeTag(owner), recipesTag(storeId)],
    }),
    updateRecipe: build.mutation<Ingredient[], { storeId: string; owner: RecipeOwner; ingredients: RecipeLine[] }>({
      query: ({ storeId, owner, ingredients }) => ({ url: recipeUrl(storeId, owner), method: "PUT", body: { ingredients } }),
      // The list counts the recipes each ingredient is in.
      invalidatesTags: (_res, _err, { storeId, owner }) => [recipeTag(owner), ingredientsTag(storeId)],
    }),
  }),
});

export const {
  useGetIngredientsQuery,
  useGetIngredientBadgeQuery,
  useCreateIngredientMutation,
  useUpdateIngredientMutation,
  useDeleteIngredientMutation,
  useGetStockMovementsQuery,
  useRecordStockMovementMutation,
  useGetRecipeQuery,
  useUpdateRecipeMutation,
} = inventoryApi;
