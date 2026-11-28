/**
 * Runs in the browser before any of the app's code (Next's
 * instrumentation-client). Zod 4 probes `Function("")` when a schema is
 * created, and the CSP has no 'unsafe-eval' (lib/csp.ts): the config has to
 * be set before the first module that builds a schema, which an import from
 * a provider can't promise (the AI SDK, in the panel's layout, builds its
 * schemas as it loads, and reported the probe on the store page).
 */
import "@/lib/zod-config";
