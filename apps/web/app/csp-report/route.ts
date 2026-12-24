import { trace } from "@opentelemetry/api";

/**
 * Receives Content-Security-Policy violation reports (the policy is
 * Report-Only for now: lib/csp.ts) and logs one line each, so the policy can
 * be tightened and then enforced. Nothing is stored.
 */
export async function POST(request: Request) {
  // The Reporting API sends several reports in one request.
  const text = (await request.text()).slice(0, 64_000);
  try {
    const body = JSON.parse(text) as Record<string, unknown> | Record<string, unknown>[];
    const reports = Array.isArray(body)
      ? body.filter((entry) => !entry.type || entry.type === "csp-violation").map((entry) => entry.body ?? entry)
      : [body["csp-report"] ?? body];
    for (const report of reports as Record<string, unknown>[]) {
      const violation = {
        directive: report["effective-directive"] ?? report.effectiveDirective ?? report["violated-directive"],
        blocked: report["blocked-uri"] ?? report.blockedURL,
        page: report["document-uri"] ?? report.documentURL,
        source: report["source-file"] ?? report.sourceFile,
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
