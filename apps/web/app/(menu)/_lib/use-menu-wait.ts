"use client";

import type { PublicMenu, WaitEstimate } from "@react-menu/contracts";
import { useHydrated } from "@/hooks/use-hydrated";
import { useGetMenuWaitQuery } from "@/redux/features/public/publicApi";

/**
 * How long a new order takes now: the menu's own `store.wait` (the server's
 * HTML), then refreshed every minute while the page is in view (the queue
 * moves while the menu stays open). With the bag's `lines`, for those
 * pastries instead of one. A closed store has no "now": its fixed number,
 * not asked again.
 */
export function useMenuWait(
  store: Pick<PublicMenu["store"], "slug" | "wait" | "isOpen">,
  lines: { itemId: string; quantity: number }[] = []
): WaitEstimate {
  const hydrated = useHydrated();
  // In a fixed order: the same bag is the same request.
  const bag = lines
    .map((line) => `${line.itemId}:${line.quantity}`)
    .sort()
    .join(",");
  const { data } = useGetMenuWaitQuery(
    { slug: store.slug, lines: bag || undefined },
    { skip: !hydrated || !store.isOpen, pollingInterval: 60_000, skipPollingIfUnfocused: true }
  );
  return (store.isOpen && data) || store.wait;
}

/** "Pronto em ~12 min agora" from the kitchen's queue; the store's fixed estimate otherwise. */
export function waitLabel(wait: WaitEstimate) {
  return wait.live ? `Pronto em ~${wait.minutes} min agora` : `Retirada em ~${wait.minutes} min`;
}
