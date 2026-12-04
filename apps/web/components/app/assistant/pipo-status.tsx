"use client";

import type { ReactNode } from "react";
import { useParams } from "next/navigation";
import { useHydrated } from "@/hooks/use-hydrated";
import type { PipoMood } from "@/lib/pipo";
import { useAppSelector } from "@/redux/hooks";
import { PipoAvatar, PIPO_STAGE } from "./pipo-avatar";

/**
 * The person talks to Pipo (managers and attendants): in the URL's store,
 * or in any of theirs where the URL names none of them (an unknown /app/*
 * URL is the `[...missing]` catch-all, without a `store` param). After
 * hydration (the server renders the icon).
 */
export function useKnowsPipo() {
  const params = useParams<{ store?: string; missing?: string[] }>();
  const storeId = params.store ?? (params.missing?.[0] === "stores" ? params.missing[1] : undefined);
  const knows = useAppSelector((state) => {
    const user = state.auth.user;
    if (!user) return false;
    if (user.superUser) return true;
    const here = user.stores.filter((store) => store.id === storeId);
    return (here.length > 0 ? here : user.stores).some((store) => store.role === "manager" || store.role === "attendant");
  });
  return useHydrated() && knows;
}

/**
 * Pipo on the panel's 404 and error pages, in front of the faded code: he
 * searched and found nothing, something went wrong, or he dozes while the
 * internet is out. Only for whoever meets him in the panel (the kitchen and
 * partners keep the icon). Follows the pointer; decorative.
 */
export function PipoStatus({ mood, icon }: { mood: PipoMood; /** Rendered (a server page passes it). */ icon: ReactNode }) {
  if (!useKnowsPipo()) {
    return (
      <span className="relative flex size-16 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-primary/25">
        {icon}
      </span>
    );
  }
  return (
    <span className="relative">
      <PipoAvatar mood={mood} size={PIPO_STAGE} />
    </span>
  );
}

/** A line that names Pipo for whoever knows him, and says it plainly for the rest. */
export function PipoLine({ pipo, plain }: { pipo: string; plain: string }) {
  return useKnowsPipo() ? pipo : plain;
}
