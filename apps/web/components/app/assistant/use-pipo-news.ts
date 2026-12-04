"use client";

import { useEffect, useState } from "react";
import { useHydrated } from "@/hooks/use-hydrated";
import { BUSINESS_TIMEZONE } from "@/lib/opening-hours";
import { briefLines, greetingAt, milestonesOf, type Milestone } from "@/lib/pipo-news";
import { addDays, businessToday } from "@/lib/report-period";
import { useGetPayLaterSummaryQuery } from "@/redux/features/order/orderApi";
import { useGetDashboardPulseQuery, useGetSalesReportQuery } from "@/redux/features/report/reportApi";

export type PipoNews =
  | { kind: "celebrate"; key: string; milestone: Milestone; all: string[] }
  | { kind: "brief"; key: "brief"; greeting: string; lines: string[] };

/** What was told, per person and store, for one business day. */
type Told = { scope: string; date: string; keys: string[]; quiet: boolean };

/** On this browser: no news from Pipo at all (the brief's "Não mostrar mais"). */
const QUIET_KEY = "pipo:quiet";
const toldKey = (scope: string) => `pipo-news:${scope}`;

function readTold(scope: string, date: string): Told {
  try {
    const saved = JSON.parse(window.localStorage.getItem(toldKey(scope)) ?? "null") as { date?: string; keys?: string[] } | null;
    return {
      scope,
      date,
      keys: saved?.date === date ? (saved.keys ?? []) : [],
      quiet: window.localStorage.getItem(QUIET_KEY) === "1",
    };
  } catch {
    return { scope, date, keys: [], quiet: false };
  }
}

function save(told: Told) {
  try {
    window.localStorage.setItem(toldKey(told.scope), JSON.stringify({ date: told.date, keys: told.keys }));
    if (told.quiet) window.localStorage.setItem(QUIET_KEY, "1");
  } catch {
    // Private mode or full storage: told again after a reload.
  }
}

const hourNow = () =>
  Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: BUSINESS_TIMEZONE }).format(new Date()));

/** The pulse is polled: a milestone shows up within this long of being reached. */
const PULSE_MS = 5 * 60_000;

/**
 * Pipo's news for a manager, one at a time: a milestone the store reached
 * today (each once a day), then the morning brief (once a business day).
 * Each is told until `done` (closed, timed out or acted on); `silence` stops
 * them on this browser. Nothing is read before hydration (the first render
 * matches the server's).
 */
export function usePipoNews({ storeId, userId, manager }: { storeId: string | null; userId: string | undefined; manager: boolean }) {
  const hydrated = useHydrated();
  const scope = `${userId ?? "anon"}:${storeId}`;
  const today = hydrated ? businessToday() : "";
  const [told, setTold] = useState<Told | null>(null);
  const live = hydrated && manager && storeId !== null;
  // Read on the first render after hydration, again for another store or a new day.
  if (live && (told === null || told.scope !== scope || told.date !== today)) setTold(readTold(scope, today));
  const listening = live && told !== null && !told.quiet;
  const briefDue = listening && !told.keys.includes("brief");

  const id = storeId ?? "";
  const pulse = useGetDashboardPulseQuery(id, { skip: !listening, pollingInterval: PULSE_MS });
  const yesterday = addDays(today || "2000-01-01", -1);
  const week = useGetSalesReportQuery({ storeId: id, from: addDays(yesterday, -7), to: yesterday }, { skip: !briefDue });
  const lastDay = useGetSalesReportQuery({ storeId: id, from: yesterday, to: yesterday }, { skip: !briefDue });
  const payLater = useGetPayLaterSummaryQuery(id, { skip: !briefDue });

  // Merged with what another tab may have saved meanwhile (it told something, or silenced him).
  const keep = (next: Told) => {
    const stored = readTold(next.scope, next.date);
    const merged = { ...next, keys: [...new Set([...stored.keys, ...next.keys])], quiet: stored.quiet || next.quiet };
    save(merged);
    setTold(merged);
  };
  // Another tab told something or silenced him: this one knows at once.
  useEffect(() => {
    if (!live) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key === toldKey(scope) || event.key === QUIET_KEY) setTold(readTold(scope, today));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [live, scope, today]);
  /** Told: not again today (`keys`: the news' and, for a milestone, the lower ones reached with it). */
  const done = (keys: string[]) => told && keep({ ...told, keys: [...new Set([...told.keys, ...keys])] });
  /** No more news on this browser (the brief that asked it is told, in the same update). */
  const silence = () => told && keep({ ...told, quiet: true, keys: [...new Set([...told.keys, "brief"])] });

  let news: PipoNews | null = null;
  if (listening) {
    // Today's numbers only (the pulse may still hold yesterday's right after midnight).
    const reached = pulse.data?.date === today ? milestonesOf(pulse.data) : [];
    const fresh = reached.find((milestone) => !told.keys.includes(milestone.key));
    if (fresh) {
      // A round count told: the lower counts reached with it are not told after it.
      const counts = fresh.key.startsWith("orders-") ? reached.filter((milestone) => milestone.key.startsWith("orders-")) : [fresh];
      news = { kind: "celebrate", key: fresh.key, milestone: fresh, all: counts.map((milestone) => milestone.key) };
    } else if (briefDue) {
      // First loads only: a poll of the pulse doesn't take the brief off the screen.
      const settled = [week, lastDay, pulse, payLater].every((query) => !query.isLoading);
      const lines = settled ? briefLines({ week: week.data, yesterday: lastDay.data, pulse: pulse.data, payLater: payLater.data }) : [];
      if (lines.length > 0) news = { kind: "brief", key: "brief", greeting: greetingAt(hourNow()), lines };
    }
  }

  return { news, done, silence };
}
