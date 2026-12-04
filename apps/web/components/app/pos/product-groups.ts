import type { PublicMenuItem } from "@react-menu/contracts";
import { CATEGORY_ACCENTS } from "@/components/app/pos/product-card";
import { normalizeSearch } from "@/utils/string";

/** A category of products on a POS screen, with its accent color. */
export type ProductGroup = {
  id: number;
  name: string;
  accent: (typeof CATEGORY_ACCENTS)[number];
  items: PublicMenuItem[];
};

/**
 * The products a POS shows, by category (so "Tudo" reads as sections): the
 * search matches the name or description, ignoring accents and case; the
 * category picked (or all), without categories left empty. The store's POS
 * and the partner's share it.
 */
export function groupProducts(
  categories: { id: number; name: string; items: PublicMenuItem[] }[],
  query: string,
  categoryId: number | "all"
): ProductGroup[] {
  const term = normalizeSearch(query);
  return categories
    .map((category, index) => ({
      id: category.id,
      name: category.name,
      accent: CATEGORY_ACCENTS[index % CATEGORY_ACCENTS.length],
      items: category.items.filter(
        (item) => !term || normalizeSearch(`${item.name} ${item.description ?? ""}`).includes(term)
      ),
    }))
    .filter((group) => (categoryId === "all" || group.id === categoryId) && group.items.length > 0);
}
