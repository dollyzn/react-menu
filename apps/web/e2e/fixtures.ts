import { test as base, expect, type APIRequestContext, type Cookie, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { API_URL, AUTH_COOKIE, E2E_ADMIN } from "../playwright.config";

type ConsoleEntry = { type: string; text: string; url: string };

/**
 * Console noise that is not a defect of this app (dev-only tooling banners).
 */
const IGNORED = [
  /Download the React DevTools/,
  /\[HMR\]/,
  /\[Fast Refresh\]/,
  // The browser logs every non-2xx response; expected API errors (e.g. wrong
  // password) are asserted by the tests themselves.
  /Failed to load resource: the server responded with a status of/,
  // Dropped connections and offline moments simulated by the flaky-network tests.
  /Failed to load resource: net::ERR_CONNECTION_RESET/,
  /Failed to load resource: net::ERR_INTERNET_DISCONNECTED/,
];

/**
 * React 19.3 dev-only bug: when a Server Component throws notFound(), the
 * "Server Components" performance track measures it with a negative end time
 * (React clamps only the start). Not an app defect; drop when React fixes it.
 */
const REACT_DEV_MEASURE_BUG = /Failed to execute 'measure' on 'Performance': .* cannot have a negative time stamp/;

/**
 * Every test fails if the browser logs a warning or error: runtime warnings
 * (React, Base UI, hydration) are treated as defects, not noise.
 */
export const test = base.extend<{ consoleEntries: ConsoleEntry[]; pipoNews: boolean; quietPipo: void }>({
  /** Pipo's own news (milestones, the morning brief) pop up under the header: off unless a test asks for them. */
  pipoNews: [false, { option: true }],
  quietPipo: [async ({ context, pipoNews }, use) => {
    if (!pipoNews) await quietPipo(context);
    await use();
  }, { auto: true }],
  consoleEntries: [async ({ page }, use) => {
    const entries: ConsoleEntry[] = [];
    page.on("console", (msg) => {
      if (!["warning", "error"].includes(msg.type())) return;
      if (IGNORED.some((re) => re.test(msg.text()))) return;
      entries.push({ type: msg.type(), text: msg.text(), url: page.url() });
    });
    page.on("pageerror", (error) => {
      if (REACT_DEV_MEASURE_BUG.test(error.message)) return;
      entries.push({ type: "pageerror", text: error.message, url: page.url() });
    });
    // A broken image is a defect even though the console only logs it as a
    // generic failed resource (ignored above).
    page.on("response", (response) => {
      if (response.request().resourceType() === "image" && response.status() >= 400) {
        entries.push({ type: "image", text: `${response.status()} ${response.url()}`, url: page.url() });
      }
    });
    await use(entries);
    expect(entries, "browser console warnings/errors").toEqual([]);
  }, { auto: true }],
});

export { expect };

/** Pipo's news off in a browser context (a test's own contexts need it too: the fixture covers only its context). */
export async function quietPipo(context: BrowserContext) {
  await context.addInitScript(() => window.localStorage.setItem("pipo:quiet", "1"));
}

/** Demo staff created by the API seeders (development). */
export const DEMO_STAFF = {
  attendant: { email: "atendente@jjpasteis.dev", password: "demo12345" },
  kitchen: { email: "cozinha@jjpasteis.dev", password: "demo12345" },
  /** Sells for the demo partner "Açaí da Praça" (ADR 0024). */
  partner: { email: "parceiro@jjpasteis.dev", password: "demo12345" },
  /** The same partner's attendant: sells, without the commission. */
  partnerAttendant: { email: "vendedor@jjpasteis.dev", password: "demo12345" },
};

/**
 * The sign-in code last e-mailed to this address. The e2e API keeps it in
 * memory (E2E_TEST_HOOKS): there is no mail worker in the run.
 */
export async function signInCode(request: APIRequestContext, email: string) {
  const response = await request.get(`${API_URL}/api/v1/__e2e/two-factor-code`, { params: { email } });
  expect(response.ok(), `no sign-in code was sent to ${email}`).toBeTruthy();
  return (await response.json()).code as string;
}

/** Both steps through the login page (password, then the e-mail code): for specs about signing in. */
export async function login(page: Page, credentials = E2E_ADMIN, options: { landing?: RegExp } = {}) {
  await page.goto("/app/login");
  await page.getByLabel("E-mail").fill(credentials.email);
  await page.getByLabel("Senha", { exact: true }).fill(credentials.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Confirme que é você" })).toBeVisible();
  // Six digits submit by themselves.
  await page.getByLabel("Código de 6 dígitos").fill(await signInCode(page.request, credentials.email));
  // The URL first, not the navigation: entering the panel is a full page
  // load that may replace another in flight, and waitForURL then fails with
  // ERR_ABORTED. 60 s: the page may compile for the first time on `next dev`.
  await expect(page).toHaveURL(options.landing ?? /\/app\/stores\/[^/]+/, { timeout: 60_000 });
  // Then the page that stayed, so callers never act before it loaded.
  await page.waitForLoadState("load");
}

/** Session cookies per e-mail, kept for the whole run (one worker). */
const sessions = new Map<string, Cookie[]>();

/**
 * Into the panel as this user without the login page: the first time it
 * signs in through the API and keeps the session's cookies; later it puts
 * them back and only checks the session is still alive (a spec may have
 * signed it out, ended it or changed the password), signing in again if not.
 * Then it lands where signing in would (the first store's home for the
 * role). Specs about signing in or out use `login()`.
 */
export async function signIn(page: Page, credentials = E2E_ADMIN, options: { landing?: RegExp } = {}) {
  const context = page.context();
  const kept = sessions.get(credentials.email);
  if (kept) await context.addCookies(kept);
  const alive = kept && (await page.request.get(`${API_URL}/api/v1/auth/me`)).ok();
  if (!alive) {
    await context.clearCookies({ name: AUTH_COOKIE });
    await apiSignIn(page.request, credentials);
    sessions.set(
      credentials.email,
      (await context.cookies(API_URL)).filter((cookie) => cookie.name === AUTH_COOKIE),
    );
  }
  await page.goto("/app/stores");
  await expect(page).toHaveURL(options.landing ?? /\/app\/stores\/[^/]+/, { timeout: 60_000 });
  await page.waitForLoadState("load");
}

/** Both steps through the API, on a request context (its cookies keep the session). */
export async function apiSignIn(request: APIRequestContext, credentials = E2E_ADMIN) {
  const first = await request.post(`${API_URL}/api/v1/auth/login`, { data: credentials });
  expect(first.ok()).toBeTruthy();
  if ((await first.json()).data.user) return;
  const second = await request.post(`${API_URL}/api/v1/auth/two-factor`, {
    data: { code: await signInCode(request, credentials.email) },
  });
  expect(second.ok()).toBeTruthy();
}

/** Creates a store through the API as the seeded admin (who becomes a member). */
export async function createStoreViaApi(page: Page, name: string) {
  await apiSignIn(page.request);

  const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now()}`;
  const response = await page.request.post(`${API_URL}/api/v1/stores`, {
    data: { name, slug },
  });
  expect(response.ok()).toBeTruthy();
  return (await response.json()).data as { id: string; name: string; slug: string };
}

/** Authenticated API helper bound to the page's cookie jar. */
export function storeApi(page: Page, storeId: string) {
  const url = (path: string) => `${API_URL}/api/v1/stores/${storeId}${path}`;
  return {
    post: async (path: string, data: unknown) =>
      (await (await page.request.post(url(path), { data })).json()).data,
  };
}

/**
 * Picks an option from the list this select trigger opens. A select just
 * closed keeps its list mounted (hidden) and in the accessibility tree while
 * it animates out; another select with the same options (opening and closing
 * hours) must not have its option taken from that list before its own opens,
 * nor after: the option it resolved to would stay hidden for good.
 */
export async function chooseOption(trigger: Locator, option: string) {
  await trigger.click();
  // Only an open select names its list, and only once the list is mounted (aria-expanded can come first).
  await expect(trigger).toHaveAttribute("aria-controls", /.+/);
  const list = trigger.page().locator(`[id="${await trigger.getAttribute("aria-controls")}"]`);
  await list.getByRole("option", { name: option, exact: true }).click();
}

/** A finger-speed click: press at a point of the element, hold, release (a press effect gets to run). */
export async function slowClick(locator: Locator, position: { x: number; y: number }) {
  const box = (await locator.boundingBox())!;
  const page = locator.page();
  await page.mouse.move(box.x + position.x, box.y + position.y);
  await page.mouse.down();
  await page.waitForTimeout(150);
  await page.mouse.up();
}
