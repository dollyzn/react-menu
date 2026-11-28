import { trace } from "@opentelemetry/api";

/**
 * Receives Content-Security-Policy violation reports (the policy is
 * Report-Only for now: lib/csp.ts) and logs one line each, so the policy can
 * be tightened and then enforced. Nothing is stored.
 */
export async function POST(request: Request) {
  const text = (await request.text()).slice(0, 4000);
  try {
    const body = JSON.parse(text) as Record<string, unknown> | Record<string, unknown>[];
    const reports = Array.isArray(body) ? body.map((entry) => entry.body ?? entry) : [body["csp-report"] ?? body];
    for (const report of reports as Record<string, unknown>[]) {
      const violation = {
        directive: report["effective-directive"] ?? report.effectiveDirective ?? report["violated-directive"],
        blocked: report["blocked-uri"] ?? report.blockedURL,
        page: report["document-uri"] ?? report.documentURL,
        source: report["source-file"] ?? report.sourceFile,
      };
      console.warn("csp-report", JSON.stringify(violation));
      // On the request's span too: the traces reach Grafana, the web's logs
      // don't (Tempo: {name="POST /csp-report"}, attributes csp.*).
      const span = trace.getActiveSpan();
      for (const [key, value] of Object.entries(violation)) {
        if (value !== undefined && value !== null) span?.setAttribute(`csp.${key}`, String(value).slice(0, 500));
      }
    }
  } catch {
    // Not JSON: ignore.
  }
  return new Response(null, { status: 204 });
}
