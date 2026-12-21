import { expect, test } from "./fixtures";

// Real scrollbars (headless hides them): the page's takes room beside the content.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

test("an open drawer and its backdrop cover the whole width, where the page's scrollbar was", async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 800 });
  await page.goto("/");
  const scrollbar = await page.evaluate(() => innerWidth - document.documentElement.clientWidth);
  expect(scrollbar).toBeGreaterThan(0);
  // A handle: under the open drawer the page is hidden from getByRole. Any
  // pastry on sale: other specs sell some out before this one runs.
  const card = (await page.getByRole("button", { name: /^Pastel /, disabled: false }).first().elementHandle())!;
  const before = await card.boundingBox();

  await card.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.waitForTimeout(600); // the scroll lock comes on the next tick
  // Base UI's lock keeps the scrollbar's room: an empty strip beside the sheet
  // that the backdrop's blur stopped short of and the sheet's own scrollbar went under.
  expect(await page.evaluate(() => innerWidth - document.documentElement.clientWidth)).toBe(0);
  // The drawer floats with the same margin on both sides.
  const sheet = (await page.locator('[data-slot="drawer-popup"]').boundingBox())!;
  expect(Math.round(sheet.x)).toBe(Math.round(500 - sheet.x - sheet.width));
  expect((await page.locator('[data-slot="drawer-overlay"]').boundingBox())!.width).toBe(500);
  // The body takes the scrollbar's width as padding: the menu behind doesn't move.
  expect(await card.boundingBox()).toEqual(before);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/drawer-scrollbar.png` });

  // Closed, the page has its scrollbar back.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect.poll(() => page.evaluate(() => innerWidth - document.documentElement.clientWidth)).toBe(scrollbar);
});
