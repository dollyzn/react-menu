import type { Page } from "@playwright/test";
import { test, expect, signIn } from "./fixtures";

/**
 * What autofill (Chrome, password managers) fires when it fills a field:
 * plain events named keydown/keyup, without key, code or getModifierState,
 * on the field and up to the window. The fixture fails on the page error a
 * listener that reads them would throw.
 */
async function autofillKeys(page: Page) {
  await page.evaluate(() => {
    const target = document.activeElement ?? document.body;
    for (const type of ["keydown", "keyup"]) {
      target.dispatchEvent(new Event(type, { bubbles: true }));
      document.dispatchEvent(new Event(type));
      window.dispatchEvent(new Event(type));
    }
  });
}

test("the login takes autofill's plain key events", async ({ page }) => {
  await page.goto("/app/login");
  const password = page.getByLabel("Senha", { exact: true });
  await password.focus();
  await autofillKeys(page);
  await password.fill("still-typing");
  await expect(password).toHaveValue("still-typing");
});

test("the panel's global shortcuts take autofill's plain key events", async ({ page }) => {
  await signIn(page);
  const store = new URL(page.url()).pathname.replace(/\/$/, "");
  // The sidebar's and Pipo's shortcuts, and a table's "/" search.
  await page.goto(`${store}/items`);
  await expect(page.getByRole("table").or(page.getByRole("list")).first()).toBeVisible();
  await autofillKeys(page);
  // The kitchen's space bar.
  await page.goto(`${store}/kitchen`);
  await expect(page.locator("main")).toBeVisible();
  await autofillKeys(page);
});
