import { createStoreViaApi, expect, signIn, storeApi, test } from "./fixtures";
import type { Page } from "@playwright/test";

test.use({ viewport: { width: 1600, height: 780 } });

/**
 * Screen-reader text (`sr-only`) is absolutely positioned: inside a scroller
 * that isn't positioned it is placed against an ancestor outside it, and the
 * lines below the fold stretched the whole desktop POS (the struck-through
 * price of a promotion, "de R$ 10,00", and the ticket's "Editar").
 */
async function promoStore(page: Page) {
  const store = await createStoreViaApi(page, "Rolagem do PDV");
  const api = storeApi(page, store.id);
  const salgados = await api.post("/categories", { name: "Salgados" });
  for (let i = 1; i <= 30; i++) await api.post(`/categories/${salgados.id}/items`, { name: `Salgado ${i}`, price: 8 });
  const promo = await api.post("/categories", { name: "Em promoção" });
  for (let i = 1; i <= 6; i++) await api.post(`/categories/${promo.id}/items`, { name: `Pastel ${i}`, price: 10 });
  await api.post("/promotions", {
    name: "Pastel em dobro",
    discountType: "percent",
    value: 20,
    weekdays: null,
    startTime: null,
    endTime: null,
    startsOn: null,
    endsOn: null,
    itemIds: [],
    categoryIds: [promo.id],
  });
  await page.context().clearCookies();
  await signIn(page);
  await page.goto(`/app/stores/${store.id}/pos`, { timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Pastel 6 R\$/ })).toBeAttached();
}

const pageOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);

test("desktop POS: promotions below the fold don't make the page scroll", async ({ page }) => {
  await promoStore(page);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
});

test("desktop POS: a long ticket scrolls inside its column, never the page", async ({ page }) => {
  await promoStore(page);
  for (let i = 1; i <= 15; i++) await page.getByRole("button", { name: new RegExp(`^Salgado ${i} R\\$`) }).click();
  await expect(page.getByRole("complementary").getByRole("listitem")).toHaveCount(15);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
});

test("desktop POS: after a sale the customer's name is gone and doesn't come back", async ({ page }) => {
  await promoStore(page);
  await page.getByRole("button", { name: /^Salgado 1 R\$/ }).click();
  const ticket = page.getByRole("complementary");
  const name = ticket.getByRole("combobox", { name: "Nome do cliente" });
  await name.pressSequentially("Ana Venda");
  await ticket.getByRole("group", { name: "Enviar pago em" }).getByRole("button", { name: "Dinheiro" }).click();
  const cash = page.getByRole("dialog", { name: "Enviar o pedido pago" });
  await cash.getByRole("textbox", { name: "Valor recebido em dinheiro" }).fill("1000");
  await cash.getByRole("button", { name: /^Enviar · Dinheiro/ }).click();
  await expect(page.getByText(/Pedido #\d+ enviado/)).toBeVisible();
  // The field keeps a draft while focused: the sale's reset must replace it,
  // and leaving the field must not write the old name into the new ticket.
  await expect(name).toHaveValue("");
  await name.focus();
  await name.blur();
  await expect(name).toHaveValue("");
});

test.describe("between phone and desktop", () => {
  test.use({ viewport: { width: 900, height: 780 } });

  test("the floating ticket bar spans the page beside the sidebar, never over it", async ({ page }) => {
    await promoStore(page);
    await page.getByRole("button", { name: /^Salgado 1 R\$/ }).click();
    const bar = page.getByRole("button", { name: /Comanda \(1\)/ });
    await expect(bar).toBeInViewport();
    // Fixed across the screen, it went over the sidebar (or under it, once the
    // page was isolated); it lives in the products column now.
    const products = (await page.getByRole("region", { name: "Produtos" }).boundingBox())!;
    const box = (await bar.boundingBox())!;
    expect(products.x).toBeGreaterThan(0);
    expect(box.x).toBeGreaterThanOrEqual(products.x);
    expect(box.x + box.width).toBeLessThanOrEqual(products.x + products.width);
    await bar.click({ trial: true, position: { x: 24, y: 28 } });
  });
});
