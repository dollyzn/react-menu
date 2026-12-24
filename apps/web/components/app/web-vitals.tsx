"use client";

import { useReportWebVitals } from "next/web-vitals";
import { VITALS, vitalPage, type VitalName, type VitalReport } from "@/lib/web-vitals";

type Metric = Parameters<Parameters<typeof useReportWebVitals>[0]>[0];

const queue: VitalReport[] = [];
let listening = false;

/** Sent in one request when the page is hidden (switched away, closed), as web.dev advises. */
function flush() {
  if (queue.length === 0) return;
  const body = JSON.stringify(queue.splice(0));
  const blob = new Blob([body], { type: "application/json" });
  if (!navigator.sendBeacon?.("/vitals", blob)) {
    void fetch("/vitals", { method: "POST", body, keepalive: true, headers: { "content-type": "application/json" } }).catch(
      () => undefined
    );
  }
}

// Module-level: a stable callback, so Next never reports a measure twice.
function report(metric: Metric) {
  if (!VITALS.includes(metric.name as VitalName)) return;
  queue.push({
    name: metric.name as VitalName,
    value: metric.value,
    rating: metric.rating,
    // The page it was measured on: INP and CLS are final only when it is left.
    page: vitalPage(metric.navigationURL ?? location.href),
    navigationType: metric.navigationType,
  });
  if (!listening) {
    listening = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flush();
    });
  }
  if (queue.length >= 10) flush();
}

/**
 * Measures LCP, INP, CLS, FCP and TTFB in the visitor's browser and sends
 * them to `/vitals`, which puts them in Grafana (root layout).
 */
export function WebVitals() {
  useReportWebVitals(report);
  return null;
}
