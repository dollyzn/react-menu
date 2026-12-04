"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { RotateCcw } from "lucide-react";
import type { PublicOrderSummary } from "@react-menu/contracts";
import { Button } from "@/components/ui/button";
import { useRehydrated } from "@/hooks/use-rehydrated";
import { useGetOrderHistoryQuery } from "@/redux/features/public/publicApi";
import { useAppSelector } from "@/redux/hooks";
import { useReorder } from "../_lib/customer-orders";

/** What an order had, the same way whatever the order of its lines: "1× Coca-Cola · 2× Pastel de Carne". */
const contentsOf = (order: PublicOrderSummary) =>
  [...order.items]
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR") || a.quantity - b.quantity)
    .map((item) => `${item.quantity}× ${item.name}`)
    .join(" · ");

/** The same, add-ons and picks included: two orders are "the same" only if this matches. */
const sameAs = (order: PublicOrderSummary) =>
  order.items
    .map((item) => `${item.quantity}× ${item.name} [${[...(item.details ?? [])].sort().join(", ")}]`)
    .sort()
    .join(" · ");

/**
 * The order this device repeats most at this store ("O de sempre", two or
 * more times), else its last one ("Seu último pedido"); delivered orders
 * only. Pure.
 */
export function usualOrder(orders: PublicOrderSummary[], storeSlug: string) {
  const past = orders
    .filter((order) => order.store.slug === storeSlug && order.status === "completed" && order.items.length > 0)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (past.length === 0) return null;
  const counts = new Map<string, { order: PublicOrderSummary; times: number }>();
  for (const order of past) {
    const key = sameAs(order);
    const seen = counts.get(key);
    // The newest of each kind is the one asked again (its add-ons and notes).
    counts.set(key, { order: seen?.order ?? order, times: (seen?.times ?? 0) + 1 });
  }
  const usual = [...counts.values()].sort((a, b) => b.times - a.times)[0];
  return usual.times >= 2
    ? { kind: "usual" as const, order: usual.order, times: usual.times }
    : { kind: "last" as const, order: past[0], times: 1 };
}

/**
 * "Pedir de novo em 1 toque" on the menu's first screen, for a device that
 * already ordered here: its usual order (or the last one), back in the bag
 * with today's prices (`useReorder`: what is gone is left out and said).
 * Only after the device's orders are read (nothing in the server's HTML).
 */
export function UsualOrder({ storeSlug }: { storeSlug: string }) {
  const rehydrated = useRehydrated();
  const reduce = useReducedMotion();
  const pathname = usePathname();
  const reorder = useReorder();
  const [busy, setBusy] = useState(false);
  // The same request as the header's "Meus pedidos" (one cache entry).
  const recent = useAppSelector((state) => state.customer.recentOrders);
  const tokenMap = useAppSelector((state) => state.customer.tokens);
  const tokens = recent.map((order) => order.publicToken);
  const links = Object.entries(tokenMap ?? {}).map(([slug, token]) => ({ storeSlug: slug, token }));
  const { data } = useGetOrderHistoryQuery(
    { tokens, links },
    { skip: !rehydrated || (tokens.length === 0 && links.length === 0) }
  );
  const usual = data ? usualOrder(data.orders, storeSlug) : null;

  const again = async () => {
    if (!usual) return;
    setBusy(true);
    await reorder(usual.order.publicToken, storeSlug, pathname);
    setBusy(false);
  };

  return (
    <AnimatePresence initial={false}>
      {usual && (
        <motion.section
          key="usual"
          aria-label={usual.kind === "usual" ? "O de sempre" : "Seu último pedido"}
          initial={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
          animate={reduce ? { opacity: 1 } : { opacity: 1, height: "auto" }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
          className="overflow-hidden"
        >
          <div className="mt-4 flex items-center gap-3 rounded-2xl border bg-card p-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <RotateCcw className="size-5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">
                {usual.kind === "usual" ? "O de sempre" : "Seu último pedido"}
                {usual.kind === "usual" && (
                  <span className="font-normal text-muted-foreground"> · pedido {usual.times} vezes</span>
                )}
              </p>
              <p className="truncate text-sm text-muted-foreground">{contentsOf(usual.order)}</p>
            </div>
            <Button size="sm" className="shrink-0 rounded-full" loading={busy} onClick={() => void again()}>
              Pedir de novo
            </Button>
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
}
