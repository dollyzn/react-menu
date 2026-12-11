/**
 * The stock's cache tags (one place, like `catalogTags`): the store's
 * ingredients (list, counts, the overview's low stock), one ingredient's
 * history, and the recipes of items and add-ons.
 */

export type RecipeOwner = { kind: "item" | "addon"; id: string };

/** The store's ingredients: every list and the numbers built on them. */
export const ingredientsTag = (storeId: string) => ({ type: "Ingredient" as const, id: `store-${storeId}` });

/** One ingredient's history. */
export const movementsTag = (ingredientId: number) => ({ type: "Ingredient" as const, id: `movements-${ingredientId}` });

/** One item's or add-on's recipe. */
export const recipeTag = (owner: RecipeOwner) => ({ type: "Ingredient" as const, id: `recipe-${owner.kind}-${owner.id}` });

/** Every recipe of the store (an ingredient deleted leaves them all). */
export const recipesTag = (storeId: string) => ({ type: "Ingredient" as const, id: `recipes-${storeId}` });
