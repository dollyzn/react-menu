import { SearchX } from "lucide-react";
import type { PublicMenuItem } from "@react-menu/contracts";
import { CATEGORY_ACCENTS, ProductCard } from "@/components/app/pos/product-card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export type ProductGroup = {
  id: number;
  name: string;
  accent: (typeof CATEGORY_ACCENTS)[number];
  items: PublicMenuItem[];
};

/** The POS products: skeletons while the menu loads, the empty search, or the cards by category. */
export function ProductGrid({
  loading,
  groups,
  query,
  showHeadings,
  quantityOf,
  leftFor,
  onAdd,
  onClearQuery,
}: {
  loading: boolean;
  groups: ProductGroup[];
  query: string;
  /** One category selected: its name is already on the chip. */
  showHeadings: boolean;
  /** Units of the item already in the ticket. */
  quantityOf: (itemId: string) => number;
  /** Units the stock still allows (null = no limit). */
  leftFor: (itemId: string) => number | null;
  onAdd: (item: PublicMenuItem) => void;
  onClearQuery: () => void;
}) {
  if (loading) {
    return (
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 12 }).map((_, i) => (
          <Skeleton key={i} className="h-18.5 rounded-xl" />
        ))}
      </div>
    );
  }
  if (groups.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 py-16 text-center text-muted-foreground">
        <SearchX className="size-10" />
        <p className="text-sm">
          {query ? <>Nenhum produto encontrado para “{query}”.</> : "Nenhum produto nesta categoria."}
        </p>
        {query && (
          <Button variant="outline" size="sm" onClick={onClearQuery}>
            Limpar busca
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {groups.map((group, groupIndex) => (
        <section
          key={group.id}
          {...(showHeadings ? { "aria-labelledby": `pos-category-${group.id}` } : { "aria-label": group.name })}
        >
          {showHeadings && (
            <h3 id={`pos-category-${group.id}`} className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <span aria-hidden className={cn("size-2.5 rounded-full", group.accent.dot)} />
              {group.name}
              <span className="font-normal text-muted-foreground tabular-nums">{group.items.length}</span>
              <span aria-hidden className="h-px flex-1 bg-border" />
            </h3>
          )}
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {group.items.map((item, index) => (
              <ProductCard
                key={item.id}
                item={item}
                // The first row is on screen at once (and often the LCP): no lazy loading.
                eager={groupIndex === 0 && index < 6}
                accent={group.accent.border}
                quantity={quantityOf(item.id)}
                left={leftFor(item.id)}
                onAdd={() => onAdd(item)}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
