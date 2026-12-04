import PartnerCatalogMode from '#enums/partner_catalog_mode'

/** What a partner may sell (ADR 0024), loaded once for a menu or an order. */
export type PartnerCatalog = {
  mode: PartnerCatalogMode
  categoryIds: Set<number>
  excludedItemIds: Set<string>
}

/** The whole menu, or the chosen categories minus the items left out. */
export function sellsItem(catalog: PartnerCatalog, item: { id: string; categoryId: number }) {
  if (catalog.mode === PartnerCatalogMode.ALL) return true
  return catalog.categoryIds.has(item.categoryId) && !catalog.excludedItemIds.has(item.id)
}
