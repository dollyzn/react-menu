import { trace } from "@opentelemetry/api";
import { readBodyUpTo } from "@/lib/read-body";
import { readVitals } from "@/lib/web-vitals";

/**
 * Web Vitals measured in the visitors' browsers (`components/app/web-vitals.tsx`):
 * a span each, so they reach Grafana with the traces (Tempo:
 * `{name="web-vital"}`, attributes `web_vital.*`). Nothing is stored here;
 * without OpenTelemetry (development, e2e) the spans go nowhere.
 */
export async function POST(request: Request) {
  const text = await readBodyUpTo(request, 16_000);
  if (text === null) return new Response(null, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 204 });
  }
  const tracer = trace.getTracer("react-menu-web");
  for (const vital of readVitals(body)) {
    const span = tracer.startSpan("web-vital");
    span.setAttributes({
      "web_vital.name": vital.name,
      "web_vital.value": vital.value,
      "web_vital.rating": vital.rating,
      "web_vital.page": vital.page,
      ...(vital.navigationType ? { "web_vital.navigation_type": vital.navigationType } : {}),
    });
    span.end();
  }
  return new Response(null, { status: 204 });
}
