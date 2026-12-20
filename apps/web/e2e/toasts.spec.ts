import { test, expect, signIn, DEMO_STAFF } from "./fixtures";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

/**
 * On a touch screen a tap on a toast emulated hovering the stack, which
 * sonner takes as "expanded" and pauses every toast until a mouseleave that
 * never comes: they stopped closing and piled up.
 */
test("toasts on a touch screen close by themselves after one was tapped", async ({ page }) => {
  await signIn(page, DEMO_STAFF.attendant);
  await page.goto(page.url().replace(/\/orders$/, "/pos"));

  // "Limpar" on the ticket shows a toast ("Comanda limpa").
  await page.getByRole("button", { name: /^Pastel de Carne R\$/ }).tap();
  if (await page.getByRole("dialog").isVisible()) await page.getByRole("dialog").getByRole("button", { name: /Adicionar/ }).tap();
  await page.getByRole("button", { name: /Comanda \(1\)/ }).tap();
  const drawer = page.getByRole("dialog", { name: "Comanda" });
  await drawer.getByRole("button", { name: "Limpar", exact: true }).tap();
  await expect(drawer).toBeHidden();
  const toasts = page.locator("[data-sonner-toast]");
  await expect(toasts).toHaveCount(1);
  // Tapped (not its buttons): the stack must not stay "hovered". A phone
  // follows the touch with compatibility mouse events (no pointer events of
  // their own), which Chromium's touch emulation doesn't send: sent here.
  const text = toasts.first().getByText("Comanda limpa");
  await text.tap();
  await text.evaluate((element) => {
    element.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: document.body }));
    element.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
  });

  // Sonner's 4 s, plus its exit animation (it stayed, and the next ones too).
  await expect(toasts).toHaveCount(0, { timeout: 10_000 });
});
