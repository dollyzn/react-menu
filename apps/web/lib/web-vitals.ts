import { redactUrl } from "@/lib/redact-url";

/** The measures kept: Core Web Vitals plus the two that explain a slow LCP. */
export const VITALS = ["LCP", "INP", "CLS", "FCP", "TTFB"] as const;
export type VitalName = (typeof VITALS)[number];

/** One measure as the page sends it to `/vitals`. */
export type VitalReport = {
  name: VitalName;
  value: number;
  rating: "good" | "needs-improvement" | "poor";
  /** The path the measure belongs to, tokens masked; never the query. */
  page: string;
  navigationType?: string;
};

const RATINGS = new Set(["good", "needs-improvement", "poor"]);

/** The path of a page, as telemetry may keep it: no query, tokens masked. */
export function vitalPage(url: string) {
  try {
    return redactUrl(new URL(url, "http://local").pathname);
  } catch {
    return "/";
  }
}

/** What `/vitals` accepts: known names, finite numbers, short strings (anyone can post there). */
export function readVitals(body: unknown): VitalReport[] {
  if (!Array.isArray(body)) return [];
  return body.slice(0, 20).flatMap((entry) => {
    const { name, value, rating, page, navigationType } = (entry ?? {}) as Record<string, unknown>;
    if (!VITALS.includes(name as VitalName)) return [];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return [];
    if (typeof rating !== "string" || !RATINGS.has(rating)) return [];
    if (typeof page !== "string" || !page.startsWith("/")) return [];
    return [
      {
        name: name as VitalName,
        value,
        rating: rating as VitalReport["rating"],
        // Masked again: the page already did, but the body is anyone's.
        page: vitalPage(page.slice(0, 200)),
        navigationType: typeof navigationType === "string" ? navigationType.slice(0, 40) : undefined,
      },
    ];
  });
}
