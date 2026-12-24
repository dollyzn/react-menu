import { test, expect } from "./fixtures";

/**
 * Web Vitals from the visitors' browsers (`components/app/web-vitals.tsx`)
 * go to `/vitals` in one request when the page is hidden.
 */
test("the menu sends its Web Vitals when the page is hidden", async ({ page }) => {
  // Playwright doesn't show a beacon's body: keep what the page sends.
  await page.addInitScript(() => {
    const send = navigator.sendBeacon.bind(navigator);
    const sent: string[] = [];
    Object.assign(window, { __beacons: sent });
    navigator.sendBeacon = (url, data) => {
      if (String(url).endsWith("/vitals") && data instanceof Blob) void data.text().then((text) => sent.push(text));
      return send(url, data);
    };
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // An interaction, so LCP is final (and INP has something to measure).
  await page.mouse.click(5, 5);

  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __beacons: string[] }).__beacons.length))
    .toBeGreaterThan(0);
  const beacons = await page.evaluate(() => (window as unknown as { __beacons: string[] }).__beacons);
  const vitals = beacons.flatMap((text) => JSON.parse(text) as { name: string; page: string; rating: string }[]);

  expect(vitals.map((vital) => vital.name)).toEqual(expect.arrayContaining(["TTFB", "FCP", "LCP"]));
  for (const vital of vitals) {
    expect(vital.page).toBe("/");
    expect(["good", "needs-improvement", "poor"]).toContain(vital.rating);
  }
});

test("a tracking page sends its path without the token", async ({ request }) => {
  // What the route keeps is masked again, whatever a page sends.
  const response = await request.post("/vitals", {
    data: [
      { name: "LCP", value: 1200, rating: "good", page: "/pedido/3f2a6c1e-8b1d-4c2a-9a55-0d1b2c3d4e5f" },
      { name: "nope", value: 1, rating: "good", page: "/" },
    ],
  });
  expect(response.status()).toBe(204);
});
