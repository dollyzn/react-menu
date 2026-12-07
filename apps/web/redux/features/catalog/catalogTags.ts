/**
 * Cache tags of the catalog (categories, items, add-ons, choice groups),
 * shared by every API and hook that reads or changes them (the panel's
 * screens, the public menu, the POS, partners, the assistant, realtime).
 * One place, so a refetch never misses a spelling.
 */

/** Every item list of a store (the table, a category's items, the menu order). */
export const itemsTag = (storeId: string) => ({ type: "Item" as const, id: `store-${storeId}` });

/** One item. */
export const itemTag = (itemId: string) => ({ type: "Item" as const, id: itemId });

/** The menu as customers, the POS and partners read it (availability, prices, photos). */
export const publicMenuTag = { type: "Item" as const, id: "PUBLIC_MENU" };

/** The store's categories. */
export const categoriesTag = (storeId: string) => ({ type: "Category" as const, id: `store-${storeId}` });

/** One category. */
export const categoryTag = (categoryId: number) => ({ type: "Category" as const, id: String(categoryId) });

/** The store's add-ons, and every item's list of them. */
export const addonsTag = (storeId: string) => ({ type: "Addon" as const, id: `store-${storeId}` });

/** One add-on. */
export const addonTag = (addonId: string) => ({ type: "Addon" as const, id: addonId });

/** The store's choice groups. */
export const optionGroupsTag = (storeId: string) => ({ type: "OptionGroup" as const, id: `store-${storeId}` });

/**
 * What any change to what the store sells refreshes: the panel's lists and
 * the menu. Writes add the row's own tag; `menu.changed` from another tab
 * or person refreshes these.
 */
export const catalogTags = (storeId: string) => [
  itemsTag(storeId),
  categoriesTag(storeId),
  addonsTag(storeId),
  optionGroupsTag(storeId),
  publicMenuTag,
];

/** The add-ons offered on one item (its form's list). */
export const itemAddonsTag = (itemId: string) => ({ type: "Addon" as const, id: `item-${itemId}` });
