"use client";

import { useEffect, useRef } from "react";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup as ToggleGroupPrimitive } from "@base-ui/react/toggle-group";
import { useReducedMotion } from "motion/react-sync";
import type { PublicMenuCategory } from "@react-menu/contracts";
import { centerInStrip, useHorizontalScroll } from "@/hooks/use-horizontal-scroll";
import { cn } from "@/lib/utils";

/**
 * The POS categories as chips: "Tudo" first, each with how many products it
 * has. When they don't fit, the strip centers the chip picked (the ones on
 * both sides in view), like the pages' tabs, and takes a mouse drag.
 */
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
  const reduceMotion = useReducedMotion();
  // The wheel stays the page's (the products scroll under the strip).
  const { ref } = useHorizontalScroll<HTMLDivElement>({ verticalWheel: false });

  // The chip picked in view: at once on the first render, gliding after. Only a new
  // pick or other categories move it: the menu read again (every minute, after a
  // sale) must not pull back a strip the attendant dragged.
  const placed = useRef(false);
  const shape = categories.map((category) => category.id).join(",");
  useEffect(() => {
    const strip = ref.current;
    const chip = strip?.querySelector<HTMLElement>("[data-pressed]");
    if (!strip || !chip) return;
    centerInStrip(strip, chip, placed.current && !reduceMotion);
    placed.current = true;
  }, [ref, value, shape, reduceMotion]);

  return (
    // One tab stop; arrow keys move between categories. Always one selected.
    <ToggleGroupPrimitive
      ref={ref}
      aria-label="Categorias"
      value={[String(value)]}
      onValueChange={(next: string[]) => {
        if (next[0]) onChange(next[0] === "all" ? "all" : Number(next[0]));
      }}
      className="-mx-4 flex gap-1.5 overflow-x-auto overscroll-x-contain px-4 select-none scrollbar-none scroll-fade-x scroll-fade-12 data-dragging:cursor-grabbing data-dragging:*:pointer-events-none"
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
