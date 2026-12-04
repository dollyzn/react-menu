"use client";

import type { PublicMenu, WaitEstimate } from "@react-menu/contracts";
import { useHydrated } from "@/hooks/use-hydrated";
import { useGetMenuWaitQuery } from "@/redux/features/public/publicApi";

/**
 * How long a new order takes now: the menu's own `store.wait` (the server's
 * HTML), then refreshed every minute while the page is in view (the queue
 * moves while the menu stays open).
 */
export function useMenuWait(store: Pick<PublicMenu["store"], "slug" | "wait">): WaitEstimate {
  const hydrated = useHydrated();
  const { data } = useGetMenuWaitQuery(store.slug, {
    skip: !hydrated,
    pollingInterval: 60_000,
    skipPollingIfUnfocused: true,
  });
  return data ?? store.wait;
}

/** "Pronto em ~12 min agora" from the kitchen's queue; the store's fixed estimate otherwise. */
export function waitLabel(wait: WaitEstimate) {
  return wait.live ? `Pronto em ~${wait.minutes} min agora` : `Retirada em ~${wait.minutes} min`;
}
