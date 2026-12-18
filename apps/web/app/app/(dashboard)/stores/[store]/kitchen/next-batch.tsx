"use client";

import { motion } from "motion/react-sync";
import type { ProductionBatch } from "@react-menu/contracts";
import { IngredientBadge } from "@/components/app/ingredient-badge";
import { cn } from "@/lib/utils";
import { LAYOUT_SPRING, batchId, fillingIcons } from "./batch";

/**
 * A batch in "Próximos": small, with the full add-on labels (so "Retirar:
 * Cebola" never reads as extra onion) and its orders. The first one (`index`
 * 0) is next and grows into "Fazer agora" on large screens.
 */
export function NextBatch({ batch, index, morph }: { batch: ProductionBatch; index: number; morph: boolean }) {
  const icons = fillingIcons(batch);
  return (
    <motion.li
      layoutId={morph ? batchId(batch) : undefined}
      layout={morph}
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      // The card that becomes "Fazer agora" hands over to the morph at once.
      exit={
        morph
          ? { opacity: 0, transition: { duration: 0 } }
          : { opacity: 0 }
      }
      transition={LAYOUT_SPRING}
      style={{ borderRadius: 16 }}
      className={cn(
        "border bg-card p-4",
        index === 0 && "border-primary/30"
      )}
    >
      <div className="flex items-baseline gap-2">
        <span className="text-2xl font-black tabular-nums">
          {batch.quantity}×
        </span>
        <span className="flex-1 text-lg font-semibold">
          {batch.name}
        </span>
        {icons.length > 0 && (
          <span className="flex gap-1.5 pb-1" aria-hidden>
            {icons.map((ingredient) => (
              <IngredientBadge
                key={ingredient.name}
                badge={ingredient.badge}
                size="sm"
              />
            ))}
          </span>
        )}
      </div>
      {(batch.addons.length > 0 || batch.notes) && (
        <p className="mt-1 text-sm text-foreground/80">
          {/* Small: the full labels, so "Retirar: Cebola" never reads as extra onion. */}
          {batch.addons.join(", ")}
          {batch.notes && (
            <span className="font-medium text-warning">
              {" "}
              “{batch.notes}”
            </span>
          )}
        </p>
      )}
      <p className="mt-1 text-sm text-muted-foreground tabular-nums">
        {batch.units
          .map(
            (u) =>
              `#${u.orderNumber}${u.partnerName ? ` (${u.partnerName})` : ""}${u.cancelRequested ? " ⚠ cancelamento pedido" : ""}`
          )
          .join(" · ")}
      </p>
    </motion.li>
  );
}
