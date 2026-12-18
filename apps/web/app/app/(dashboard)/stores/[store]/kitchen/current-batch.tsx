"use client";

import { ChefHat, Check, CheckCheck, MessageSquareWarning } from "lucide-react";
import { motion } from "motion/react-sync";
import type { ProductionBatch } from "@react-menu/contracts";
import { IngredientBadge } from "@/components/app/ingredient-badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatQuantity } from "@/utils/units";
import { LAYOUT_SPRING, batchId, fillingIcons } from "./batch";

/**
 * "Fazer agora": the batch the cook makes next, big, with what to set apart,
 * whose orders it goes to and the buttons. On large screens it grows out of
 * its card in "Próximos" (shared `layoutId`); on phones it fades in.
 */
export function CurrentBatch({
  batch,
  morph,
  growing,
  onGrowing,
  saving,
  onDone,
}: {
  batch: ProductionBatch;
  /** Grow out of the queue card (large screens). */
  morph: boolean;
  /** Growing right now: the content is clipped by the box. */
  growing: boolean;
  onGrowing: (growing: boolean) => void;
  saving: boolean;
  /** "Fiz todos" (`all`) or "Fiz 1". */
  onDone: (all: boolean) => void;
}) {
  const icons = fillingIcons(batch);
  return (
    <motion.section
      layoutId={morph ? batchId(batch) : undefined}
      // Morphing from the queue card: no fade on top of it (phones fade in instead).
      initial={morph ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={LAYOUT_SPRING}
      // While it grows: the content is revealed by the box (no
      // scrollbars from content bigger than the box yet).
      onLayoutAnimationStart={() => onGrowing(true)}
      onLayoutAnimationComplete={() => onGrowing(false)}
      style={{ borderRadius: 24 }}
      aria-label="Fazer agora"
      className={cn(
        "flex h-full flex-col border-2 border-primary/40 bg-card shadow-lg lg:min-h-0",
        growing ? "overflow-hidden" : "lg:overflow-y-auto"
      )}
    >
      <motion.div
        // With the morph the content rides along with `layout` (the
        // scale is corrected, so the text never looks stretched); on
        // phones it fades in.
        layout={morph}
        initial={morph ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={
          morph ? LAYOUT_SPRING : { duration: 0.2, delay: 0.15 }
        }
        className="flex flex-1 flex-col p-5 lg:p-8"
      >
        <p className="flex items-center justify-between gap-2 text-sm font-semibold tracking-wider text-primary uppercase">
          Fazer agora
          <span className="hidden text-xs font-normal tracking-normal text-muted-foreground normal-case sm:inline">
            Arraste → pronto · ← fiz 1
          </span>
        </p>
        <div className="mt-2 flex items-baseline gap-4">
          <span className="text-7xl font-black tabular-nums lg:text-8xl">
            {batch.quantity}×
          </span>
          <h2 className="text-3xl leading-tight font-bold text-balance lg:text-5xl">
            {batch.name}
          </h2>
        </div>
        {icons.length > 0 && (
          <p className="mt-3 flex flex-wrap gap-3" aria-hidden>
            {icons.map((ingredient) => (
              <IngredientBadge
                key={ingredient.name}
                badge={ingredient.badge}
                size="xl"
              />
            ))}
          </p>
        )}

        {/* The group once, small, then its picks in strong text on a neutral chip:
    the orange on orange read poorly, and "Recheio extra:" before every pick was noise. */}
        {(batch.addonGroups ?? []).length > 0 && (
          <dl className="mt-4 flex flex-col gap-2.5">
            {(batch.addonGroups ?? []).map(
              ({ group, items }) => (
                <div
                  key={group ?? ""}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2"
                >
                  <dt className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                    {group ?? "Adicionais"}
                  </dt>
                  {items.map((item) => (
                    <dd
                      key={item}
                      className="rounded-full border border-foreground/15 bg-muted px-3 py-1 text-lg font-semibold text-foreground"
                    >
                      {item}
                    </dd>
                  ))}
                </div>
              )
            )}
          </dl>
        )}

        {batch.notes && (
          // The tinted box, with the note in the main text color: the gold text alone read faint.
          <p className="mt-4 flex items-start gap-2.5 rounded-2xl border border-warning/50 bg-warning/15 p-4 text-2xl font-semibold text-foreground">
            <MessageSquareWarning className="mt-0.5 size-7 shrink-0 text-warning" />{" "}
            {batch.notes}
          </p>
        )}

        {batch.ingredients.length > 0 && (
          <div className="mt-6">
            <p className="mb-2 text-sm font-semibold tracking-wider text-muted-foreground uppercase">
              Separe para{" "}
              {batch.quantity === 1
                ? "este pastel"
                : `os ${batch.quantity}`}
            </p>
            <ul className="grid gap-2 sm:grid-cols-2">
              {batch.ingredients.map((ingredient) => (
                <li
                  key={ingredient.name}
                  className="flex items-center gap-3 rounded-2xl bg-muted/60 px-3 py-3"
                >
                  <IngredientBadge
                    badge={ingredient.badge}
                    size="lg"
                    className="shadow-sm"
                  />
                  <span className="flex-1 text-xl font-medium">
                    {ingredient.name}
                  </span>
                  <span className="text-2xl font-bold tabular-nums">
                    {formatQuantity(
                      ingredient.quantity,
                      ingredient.unit
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div
          className="mt-6 flex flex-wrap gap-2"
          aria-label="Pedidos deste lote"
        >
          {batch.units.map((unit) => (
            <span
              key={unit.lineId}
              className={cn(
                "rounded-xl border px-3 py-1.5 text-lg font-semibold tabular-nums",
                unit.cancelRequested &&
                  "border-destructive bg-destructive/10 text-destructive"
              )}
            >
              #{unit.orderNumber}
              {unit.quantity > 1 && (
                <span className="text-muted-foreground">
                  {" "}
                  · {unit.quantity}×
                </span>
              )}
              {/* A partner's order (ADR 0024): whose it is. */}
              {unit.partnerName && (
                <span className="text-sm font-medium text-partner">
                  {" "}
                  · {unit.partnerName}
                </span>
              )}
              {unit.cancelRequested && (
                <span className="text-sm font-medium">
                  {" "}
                  · cancelamento pedido, segure
                </span>
              )}
            </span>
          ))}
        </div>

        {/* Always reachable: sticks to the screen (phones) or the card (large screens).
    Its bottom follows the card's corners (rounded-3xl inside a 2px border). */}
        <div className="sticky bottom-0 z-10 -mx-5 mt-auto -mb-5 grid gap-3 rounded-b-[calc(1.5rem-2px)] bg-card px-5 pt-6 pb-5 sm:grid-cols-2 lg:-mx-8 lg:-mb-8 lg:px-8 lg:pb-8">
          {batch.quantity > 1 && (
            <Button
              variant="outline"
              className="h-16 rounded-2xl text-xl"
              disabled={saving}
              onClick={() => onDone(false)}
            >
              <Check className="size-6" /> Fiz 1
            </Button>
          )}
          <Button
            className={cn(
              "h-16 rounded-2xl text-xl",
              batch.quantity === 1 && "sm:col-span-2"
            )}
            disabled={saving}
            onClick={() => onDone(true)}
          >
            <CheckCheck className="size-6" />
            {batch.quantity > 1
              ? `Fiz todos (${batch.quantity})`
              : "Pronto"}
          </Button>
        </div>
      </motion.div>
    </motion.section>
  );
}

export function EmptyKitchen() {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      className="flex flex-1 flex-col items-center justify-center gap-3 rounded-3xl border border-dashed p-10 text-center"
    >
      <ChefHat className="size-16 text-primary" />
      <p className="text-2xl font-bold">Tudo pronto por aqui!</p>
      <p className="text-muted-foreground">
        Os próximos pedidos aparecem sozinhos nesta tela.
      </p>
    </motion.div>
  );
}
