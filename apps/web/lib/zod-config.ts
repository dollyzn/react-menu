import { z } from "zod";

/**
 * Zod 4 probes `Function("")` to compile faster validators; the
 * Content-Security-Policy has no 'unsafe-eval' (lib/csp.ts), so the probe
 * only produced violation reports. Loaded first in the browser by
 * `instrumentation-client.ts` (and by the root providers), before any
 * module builds a schema: Zod probes when a schema is created.
 */
z.config({ jitless: true });
