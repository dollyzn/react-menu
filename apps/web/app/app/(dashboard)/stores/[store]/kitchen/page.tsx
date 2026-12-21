"use client";

import { useCallback, useState } from "react";
import { useParams } from "next/navigation";
import { AnimatePresence, MotionConfig, motion } from "motion/react-sync";
import { toast } from "sonner";
import { Bell, BellOff, ChefHat, Expand, Layers, Shrink } from "lucide-react";
import type { ProductionBatch } from "@react-menu/contracts";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";
import { Skeleton } from "@/components/ui/skeleton";
import { useGetKitchenQueueQuery, usePrepareUnitsMutation } from "@/redux/features/kitchen/kitchenApi";
import { useGetStoreByIdQuery } from "@/redux/features/store/storeApi";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { batchId } from "./batch";
import { CurrentBatch, EmptyKitchen } from "./current-batch";
import { NextBatch } from "./next-batch";
import { SwipeCard } from "./swipe-card";
import { useFullscreen, useNewBatchChime, useSpaceFinishes } from "./use-kitchen-controls";

/**
 * Kitchen display. The cook works top-down: the API already groups identical
 * pastries from nearby orders, as far ahead as the store allows
 * (`kitchenBatchLookahead`, 0 = arrival order). On large screens nothing
 * scrolls the page: the action buttons stay visible and the "next" list
 * scrolls on its own.
 */
export default function KitchenPage() {
  const { store: storeId } = useParams<{ store: string }>();
  const { data: batches = [], isLoading } = useGetKitchenQueueQuery(storeId, {
    pollingInterval: 20_000,
  });
  const { data: store } = useGetStoreByIdQuery(storeId);
  const [prepare, { isLoading: saving }] = usePrepareUnitsMutation();
  const [soundOn, setSoundOn] = useState(false);
  // The queue card growing into "Fazer agora" only where both are side by
  // side (large screens); on phones the queue is below, off screen, and the
  // morph would only cost frames.
  const morph = !useIsMobile(1024);
  /** "Fazer agora" growing out of its queue card (overflow hidden, on top). */
  const [growing, setGrowing] = useState(false);
  useNewBatchChime(batches, soundOn);

  const current = batches[0];
  const next = batches.slice(1);

  const markDone = useCallback(
    async (batch: ProductionBatch, all: boolean) => {
      const units = all
        ? batch.units.map(({ lineId, quantity }) => ({ lineId, quantity }))
        : [{ lineId: batch.units[0].lineId, quantity: 1 }];
      const made = units.reduce((sum, unit) => sum + unit.quantity, 0);

      await prepare({ storeId, units }).unwrap();
      toast.success(`${made}× ${batch.name} pronto${made > 1 ? "s" : ""}`, {
        duration: 6000,
        action: {
          label: "Desfazer",
          onClick: () =>
            prepare({
              storeId,
              units: units.map((u) => ({ ...u, quantity: -u.quantity })),
            }),
        },
      });
    },
    [prepare, storeId]
  );

  // Space bar finishes the whole current batch (keyboard or tablet keyboard).
  useSpaceFinishes(current, saving, markDone);
  const { fullscreen, toggleFullscreen } = useFullscreen();

  return (
    <MotionConfig reducedMotion="user">
      {/* A card flying off to the side (swipe) or growing out of its queue
        card passes the page's edges for a moment: clipped, so the page never
        scrolls. `clip` makes no scroll container (sticky parts keep working);
        `relative` makes it the containing block of the leaving card, which
        AnimatePresence's popLayout positions absolutely (else the clip
        wouldn't reach it). */}
      <div
        data-workspace
        className={cn(
          "relative isolate flex min-h-[calc(100svh-3rem)] flex-col gap-4 overflow-x-clip p-4 lg:h-[calc(100svh-3rem)] lg:min-h-0 lg:p-6",
          growing && "overflow-hidden"
        )}
      >
        <header className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ChefHat className="size-6 text-primary" />
            <h1 className="text-xl font-bold">Cozinha</h1>
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-sm font-medium tabular-nums">
              {batches.reduce((sum, batch) => sum + batch.quantity, 0)} na fila
            </span>
            {store && (
              <span className="hidden items-center gap-1 rounded-full border px-2.5 py-0.5 text-sm text-muted-foreground sm:flex">
                <Layers className="size-3.5" />
                {store.kitchenBatchLookahead === 0
                  ? "Ordem de chegada"
                  : `Agrupa até ${store.kitchenBatchLookahead} ${store.kitchenBatchLookahead === 1 ? "pedido" : "pedidos"} à frente`}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            {/* A fixed name; "pressed" says whether it is on. */}
            <Toggle
              variant="outline"
              aria-label="Som de novos pedidos"
              pressed={soundOn}
              onPressedChange={setSoundOn}
            >
              {soundOn ? <Bell /> : <BellOff />}
            </Toggle>
            <Button
              variant="outline"
              size="icon"
              aria-label={fullscreen ? "Sair da tela cheia" : "Tela cheia"}
              onClick={toggleFullscreen}
            >
              {fullscreen ? <Shrink /> : <Expand />}
            </Button>
          </div>
        </header>

        {isLoading ? (
          <div className="grid flex-1 gap-4 lg:min-h-0 lg:grid-cols-3 lg:grid-rows-1">
            <Skeleton className="min-h-80 rounded-3xl lg:col-span-2" />
            <Skeleton className="min-h-80 rounded-3xl" />
          </div>
        ) : !current ? (
          <EmptyKitchen />
        ) : (
          <div className="grid flex-1 gap-4 lg:min-h-0 lg:grid-cols-3 lg:grid-rows-1">
            <AnimatePresence mode="popLayout">
              <motion.div
                key={batchId(current)}
                // Above the queue column while it grows out of it.
                style={{
                  zIndex: growing ? 10 : undefined,
                  position: "relative",
                }}
                // The finished card steps aside at once when the next one morphs
                // over it (two animations at the same spot read as a flicker).
                exit={
                  morph
                    ? { opacity: 0, transition: { duration: 0.08 } }
                    : { opacity: 0, scale: 0.98 }
                }
                transition={{ type: "spring", stiffness: 300, damping: 30 }}
                className="lg:col-span-2 lg:min-h-0"
              >
                <SwipeCard
                  className="h-full"
                  disabled={saving}
                  rightLabel={
                    current.quantity > 1
                      ? `Fiz todos (${current.quantity})`
                      : "Pronto"
                  }
                  onSwipeRight={() => markDone(current, true)}
                  leftLabel="Fiz 1"
                  onSwipeLeft={() => markDone(current, false)}
                  staysAfter={(direction) =>
                    direction === -1 && current.quantity > 1
                  }
                >
                  {/* Shares its layoutId with the batch's card in "Próximos": the small
                card grows into this one. Its content fades in as the box grows, so
                the text is never seen stretched. */}
                  <CurrentBatch
                    batch={current}
                    morph={morph}
                    growing={growing}
                    onGrowing={setGrowing}
                    saving={saving}
                    // A failure is told by baseApi's toast (the swipe brings the card back by itself).
                    onDone={(all) => void markDone(current, all).catch(() => undefined)}
                  />
                </SwipeCard>
              </motion.div>
            </AnimatePresence>

            <aside
              aria-label="Próximos"
              className="flex flex-col gap-3 lg:min-h-0"
            >
              <h2 className="text-sm font-semibold tracking-wider text-muted-foreground uppercase">
                Próximos {next.length > 0 && `(${next.length})`}
              </h2>
              {next.length === 0 && (
                <p className="rounded-2xl border border-dashed p-6 text-center text-muted-foreground">
                  Nada depois deste lote.
                </p>
              )}
              {/* overflow-x-hidden: entering and leaving cards must not scroll it sideways. */}
              <motion.ul
                layoutScroll={morph}
                className="flex flex-col gap-2 overflow-x-hidden lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:scroll-fade-y"
              >
                <AnimatePresence initial={false}>
                  {next.map((batch, index) => (
                    <NextBatch key={batchId(batch)} batch={batch} index={index} morph={morph} />
                  ))}
                </AnimatePresence>
              </motion.ul>
            </aside>
          </div>
        )}
      </div>
    </MotionConfig>
  );
}
