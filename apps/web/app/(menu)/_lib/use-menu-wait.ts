"use client";

import type { PublicMenu, WaitEstimate } from "@react-menu/contracts";
import { useHydrated } from "@/hooks/use-hydrated";
import { useGetMenuWaitQuery } from "@/redux/features/public/publicApi";

/**
 * How long a new order takes now: the menu's own `store.wait` (the server's
 * HTML), then refreshed every minute while the page is in view (the queue
 * moves while the menu stays open). With the bag's `lines`, for those
 * pastries instead of one. A closed store has no "now": its fixed number,
 * not asked again; a failed request falls back to it too.
 */
export function useMenuWait(
  store: Pick<PublicMenu["store"], "slug" | "wait" | "isOpen" | "pickupEtaMinutes">,
  lines: { itemId: string; quantity: number }[] = []
): WaitEstimate {
  const hydrated = useHydrated();
  // One entry per item (the same pastry with other picks is still that pastry), in a
  // fixed order: the same bag is the same request.
  const units = new Map<string, number>();
  for (const line of lines) units.set(line.itemId, (units.get(line.itemId) ?? 0) + line.quantity);
  const bag = [...units]
    .map(([itemId, quantity]) => `${itemId}:${quantity}`)
    .sort()
    .join(",");
  // `currentData`: the answer for this bag, never the last bag's while it loads.
  const { currentData, isError } = useGetMenuWaitQuery(
    { slug: store.slug, lines: bag || undefined },
    { skip: !hydrated || !store.isOpen, pollingInterval: 60_000, skipPollingIfUnfocused: true }
  );
  if (!store.isOpen) return store.wait;
  if (currentData) return currentData;
  // The kitchen couldn't be asked (or this bag is beyond what an order takes):
  // the store's own estimate, not said to be live.
  if (isError) return { minutes: store.pickupEtaMinutes, live: false };
  return store.wait;
}

/** "~12 min" "para ficar pronto agora" from the kitchen's queue; the store's fixed estimate otherwise. */
export function waitLabel(wait: WaitEstimate) {
  return { title: `~${wait.minutes} min`, detail: wait.live ? "para ficar pronto agora" : "para retirada" };
}
