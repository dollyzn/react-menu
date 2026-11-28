import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup as ToggleGroupPrimitive } from "@base-ui/react/toggle-group";
import type { PublicMenuCategory } from "@react-menu/contracts";
import { cn } from "@/lib/utils";

/** The POS categories as chips: "Tudo" first, each with how many products it has. */
export function CategoryFilter({
  categories,
  totalItems,
  value,
  onChange,
}: {
  categories: PublicMenuCategory[];
  totalItems: number;
  value: number | "all";
  onChange: (value: number | "all") => void;
}) {
  return (
    // One tab stop; arrow keys move between categories. Always one selected.
    <ToggleGroupPrimitive
      aria-label="Categorias"
      value={[String(value)]}
      onValueChange={(next: string[]) => {
        if (next[0]) onChange(next[0] === "all" ? "all" : Number(next[0]));
      }}
      className="-mx-4 flex gap-1.5 overflow-x-auto px-4 scrollbar-none scroll-fade-x scroll-fade-12"
    >
      {[{ id: "all" as const, name: "Tudo", size: totalItems }, ...categories.map((c) => ({ ...c, size: c.items.length }))].map(
        (category) => {
          const selected = value === category.id;
          return (
            <Toggle
              key={category.id}
              value={String(category.id)}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                selected ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted"
              )}
            >
              {category.name}
              <span
                className={cn(
                  "rounded-full px-1.5 text-xs tabular-nums",
                  selected ? "bg-primary-foreground/20" : "bg-muted text-muted-foreground"
                )}
              >
                {category.size}
              </span>
            </Toggle>
          );
        }
      )}
    </ToggleGroupPrimitive>
  );
}
