import { test, expect } from "./fixtures";

/**
 * The Content-Security-Policy (Report-Only for now, lib/csp.ts) reports
 * through the Reporting API where the browser has it, and report-uri elsewhere.
 */
test("pages name their report endpoint, and both report formats are taken", async ({ request }) => {
  const page = await request.get("/");
  const policy = page.headers()["content-security-policy-report-only"] ?? "";
  expect(policy).toContain("report-to csp-endpoint");
  expect(policy).toContain("'report-sample'");
  expect(policy).toContain("report-uri /csp-report");
  expect(page.headers()["reporting-endpoints"]).toBe('csp-endpoint="/csp-report"');

  // Reporting API: a batch, other report types left out.
  const batch = await request.post("/csp-report", {
    headers: { "content-type": "application/reports+json" },
    data: [
      {
        type: "csp-violation",
        body: { effectiveDirective: "script-src-elem", blockedURL: "https://evil.test/x.js", documentURL: "http://localhost/", sample: "" },
      },
      { type: "deprecation", body: { id: "x" } },
    ],
  });
  expect(batch.status()).toBe(204);

  // report-uri (Firefox, Safari).
  const legacy = await request.post("/csp-report", {
    headers: { "content-type": "application/csp-report" },
    data: { "csp-report": { "violated-directive": "img-src", "blocked-uri": "http://evil.test/x.png" } },
  });
  expect(legacy.status()).toBe(204);
});
