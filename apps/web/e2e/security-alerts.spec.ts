import { request as playwrightRequest, type APIRequestContext } from "@playwright/test";
import { test, expect, signInCode, DEMO_STAFF } from "./fixtures";
import { API_URL } from "../playwright.config";

const FIREFOX_LINUX = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";
/** A device the account never used, another on each retry (the last one is known by then). */
const NEW_DEVICES = [
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
];

/** Both steps through the API, as a browser with this user agent. */
async function signInAs(request: APIRequestContext, credentials: { email: string; password: string }, userAgent: string) {
  const headers = { "user-agent": userAgent };
  const first = await request.post(`${API_URL}/api/v1/auth/login`, { data: credentials, headers });
  expect(first.ok()).toBeTruthy();
  if ((await first.json()).data.user) return;
  const second = await request.post(`${API_URL}/api/v1/auth/two-factor`, {
    data: { code: await signInCode(request, credentials.email) },
    headers,
  });
  expect(second.ok()).toBeTruthy();
}

test('"Não foi você?" ends every session of the account', async ({ page }, testInfo) => {
  // The kitchen's demo account: other specs sign it in again when its session ends.
  const credentials = DEMO_STAFF.kitchen;
  const known = await playwrightRequest.newContext();
  const intruder = await playwrightRequest.newContext();
  try {
    // A device the account already used, then one it never did: that one gets the alert.
    await signInAs(known, credentials, FIREFOX_LINUX);
    await signInAs(intruder, credentials, NEW_DEVICES[testInfo.retry % NEW_DEVICES.length]);
    const link = await intruder.get(`${API_URL}/api/v1/__e2e/secure-account-link`, {
      params: { email: credentials.email },
    });
    expect(link.ok(), "no new-sign-in alert was sent").toBeTruthy();
    const { url } = await link.json();

    // Opening the link changes nothing (mail scanners open links): the button does.
    await page.goto(new URL(url).pathname + new URL(url).search);
    await expect(page.getByRole("heading", { name: "Não foi você?" })).toBeVisible();
    expect((await intruder.get(`${API_URL}/api/v1/auth/me`)).status()).toBe(200);

    await page.getByRole("button", { name: "Encerrar todos os acessos" }).click();
    await expect(page.getByRole("heading", { name: "Acessos encerrados" })).toBeVisible();
    for (const session of [known, intruder]) {
      expect((await session.get(`${API_URL}/api/v1/auth/me`)).status()).toBe(401);
    }

    // Again (a reload, the link twice) still answers well.
    await page.reload();
    await page.getByRole("button", { name: "Encerrar todos os acessos" }).click();
    await expect(page.getByRole("heading", { name: "Acessos encerrados" })).toBeVisible();
    await page.getByRole("link", { name: "Ir para o login" }).click();
    await expect(page).toHaveURL(/\/app\/login$/);
  } finally {
    await known.dispose();
    await intruder.dispose();
  }
});

test('"Não foi você?": an invalid link points to the password reset', async ({ page }) => {
  await page.goto("/app/secure-account?token=link-que-nao-existe-1234567890");
  await page.getByRole("button", { name: "Encerrar todos os acessos" }).click();

  await expect(page.getByRole("heading", { name: "Link expirado" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Trocar a senha" })).toHaveAttribute("href", "/app/forgot-password");

  // Cut short by the mail client: the API's validator refuses it.
  await page.goto("/app/secure-account?token=curto");
  await page.getByRole("button", { name: "Encerrar todos os acessos" }).click();
  await expect(page.getByRole("heading", { name: "Link incompleto" })).toBeVisible();

  await page.goto("/app/secure-account");
  await expect(page.getByRole("heading", { name: "Link incompleto" })).toBeVisible();
});
