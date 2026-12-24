import { trace } from "@opentelemetry/api";
import { readBodyUpTo } from "@/lib/read-body";
import { redactUrl } from "@/lib/redact-url";

/** The most reports read from one request (a browser batches a handful). */
const MAX_REPORTS = 20;

const masked = (value: unknown) => (typeof value === "string" ? redactUrl(value) : value);

/**
 * Receives Content-Security-Policy violation reports (the policy is
 * Report-Only for now: lib/csp.ts) and logs one line each, so the policy can
 * be tightened and then enforced. Nothing is stored.
 */
export async function POST(request: Request) {
  // The Reporting API sends several reports in one request.
  const text = await readBodyUpTo(request, 64_000);
  if (text === null) return new Response(null, { status: 413 });
  try {
    const body = JSON.parse(text) as Record<string, unknown> | Record<string, unknown>[];
    const reports = Array.isArray(body)
      ? body.filter((entry) => !entry.type || entry.type === "csp-violation").map((entry) => entry.body ?? entry)
      : [body["csp-report"] ?? body];
    for (const report of (reports as Record<string, unknown>[]).slice(0, MAX_REPORTS)) {
      const violation = {
        directive: report["effective-directive"] ?? report.effectiveDirective ?? report["violated-directive"],
        // Masked like the traces' URLs: a tracking page's token, a reset link's.
        blocked: masked(report["blocked-uri"] ?? report.blockedURL),
        page: masked(report["document-uri"] ?? report.documentURL),
        source: masked(report["source-file"] ?? report.sourceFile),
        // With 'report-sample': the first 40 characters of what was blocked.
        sample: report["script-sample"] ?? report.sample,
      };
      console.warn("csp-report", JSON.stringify(violation));
      // A span of its own: the traces reach Grafana, the web's logs don't
      // (Tempo: {name="csp-violation"}, attributes csp.*).
      const span = trace.getTracer("react-menu-web").startSpan("csp-violation");
      for (const [key, value] of Object.entries(violation)) {
        if (value !== undefined && value !== null) span.setAttribute(`csp.${key}`, String(value).slice(0, 500));
      }
      span.end();
    }
  } catch {
    // Not JSON: ignore.
  }
  return new Response(null, { status: 204 });
}
