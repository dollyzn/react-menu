import { test, expect, signIn, createStoreViaApi, storeApi } from "./fixtures";
import { API_URL } from "../playwright.config";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

/** A store of its own with one item (the demo store's menu is changed by other specs). */
async function storeWithItem(page: import("@playwright/test").Page, name: string) {
  const store = await createStoreViaApi(page, name);
  const category = await storeApi(page, store.id).post("/categories", { name: "Pastéis" });
  await storeApi(page, store.id).post(`/categories/${category.id}/items`, { name: "Pastel de vento", price: 10 });
  return store;
}

test("POS on a phone: back closes the drawer on top, one at a time, and leaves the page only after", async ({ page }) => {
  const store = await storeWithItem(page, "Voltar");
  await page.context().clearCookies();
  await signIn(page);
  await page.goto(`/app/stores/${store.id}/orders`, { timeout: 30_000 });
  await page.goto(`/app/stores/${store.id}/pos`);
  await page.getByRole("button", { name: /^Pastel de vento R\$/ }).tap();

  // The ticket, then "Desconto ou cupom" over it: back closes the top one.
  const openTicket = page.getByRole("button", { name: /Comanda \(1\)/ });
  const ticket = page.getByRole("dialog", { name: "Comanda" });
  await openTicket.tap();
  await ticket.getByRole("button", { name: "Desconto ou cupom" }).tap();
  const discount = page.getByRole("dialog", { name: "Desconto ou cupom" });
  await expect(discount).toBeVisible();
  await page.goBack();
  await expect(discount).toBeHidden();
  await expect(ticket).toBeVisible();
  await page.goBack();
  await expect(ticket).toBeHidden();
  await expect(page).toHaveURL(/\/pos$/);
  await expect(openTicket).toBeVisible();

  // Closed by its own controls, it leaves no step behind: back leaves the POS.
  await openTicket.tap();
  await expect(ticket).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(ticket).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL(/\/orders$/);
});

test("POS on a phone: a sale closes the ticket and the payment together, and one back then leaves the POS", async ({
  page,
}) => {
  const store = await storeWithItem(page, "Venda");
  await page.context().clearCookies();
  await signIn(page);
  await page.goto(`/app/stores/${store.id}/orders`, { timeout: 30_000 });
  await page.goto(`/app/stores/${store.id}/pos`);
  await page.getByRole("button", { name: /^Pastel de vento R\$/ }).tap();
  await page.getByRole("button", { name: /Comanda \(1\)/ }).tap();
  const ticket = page.getByRole("dialog", { name: "Comanda" });
  await ticket.getByRole("combobox", { name: "Nome do cliente" }).fill("Zé Venda");
  await ticket.getByRole("group", { name: "Enviar pago em" }).getByRole("button", { name: "Dinheiro" }).tap();
  const cash = page.getByRole("dialog", { name: "Enviar o pedido pago" });
  await cash.getByRole("textbox", { name: "Valor recebido em dinheiro" }).fill("1000");
  await cash.getByRole("button", { name: /^Enviar · Dinheiro/ }).tap();
  await expect(cash).toBeHidden();
  await expect(ticket).toBeHidden();

  // Both stepped back over their entries at once: none is left to eat a back.
  await page.goBack();
  await expect(page).toHaveURL(/\/orders$/);
});

test("POS on a phone: Enter goes from the name to the phone, closes the keyboard there, and applies a discount", async ({
  page,
}) => {
  const store = await storeWithItem(page, "Enter");
  await page.context().clearCookies();
  await signIn(page);
  await page.goto(`/app/stores/${store.id}/pos`, { timeout: 30_000 });
  await page.getByRole("button", { name: /^Pastel de vento R\$/ }).tap();
  await page.getByRole("button", { name: /Comanda \(1\)/ }).tap();
  const ticket = page.getByRole("dialog", { name: "Comanda" });

  const name = ticket.getByRole("combobox", { name: "Nome do cliente" });
  const phone = ticket.getByRole("textbox", { name: "Celular do cliente (opcional)" });
  await expect(name).toHaveAttribute("enterkeyhint", "next");
  await expect(phone).toHaveAttribute("enterkeyhint", "done");
  await name.fill("Zé Enter");
  await name.press("Enter");
  await expect(phone).toBeFocused();
  await phone.pressSequentially("11987654321");
  await phone.press("Enter");
  await expect(phone).not.toBeFocused();

  await ticket.getByRole("button", { name: "Desconto ou cupom" }).tap();
  const discount = page.getByRole("dialog", { name: "Desconto ou cupom" });
  await discount.getByRole("button", { name: "Valor em R$" }).tap();
  const value = discount.getByRole("textbox", { name: "Valor do desconto" });
  await value.pressSequentially("100");
  await value.press("Enter");
  await expect(discount).toBeHidden();
  await expect(ticket).toContainText(/−R\$\s1,00/);
});

test("the menu on a phone: back closes the item and the bag, and stays on the menu", async ({ page }) => {
  const store = await storeWithItem(page, "Sacola");
  const base = `${API_URL}/api/v1/stores/${store.id}`;
  await page.request.patch(`${base}/status`, { data: { status: "open" } });
  await page.goto(`/${store.slug}`);

  await page.getByRole("button", { name: /^Pastel de vento/ }).tap();
  const item = page.getByRole("dialog");
  await expect(item.getByRole("button", { name: /^Adicionar/ })).toBeVisible();
  await page.goBack();
  await expect(item).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/${store.slug}$`));

  await page.getByRole("button", { name: /^Pastel de vento/ }).tap();
  await item.getByRole("button", { name: /^Adicionar/ }).tap();
  await expect(item).toBeHidden();
  await page.getByRole("button", { name: /Ver sacola/ }).tap();
  const bag = page.getByRole("dialog", { name: "Sua sacola" });
  await expect(bag).toBeVisible();
  await page.goBack();
  await expect(bag).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/${store.slug}$`));
  await expect(page.getByRole("button", { name: /Ver sacola/ })).toBeVisible();
});

test("the menu on a phone: after an order placed from the bag, closing an item stays on the menu", async ({ page }) => {
  const store = await storeWithItem(page, "Depois");
  const base = `${API_URL}/api/v1/stores/${store.id}`;
  await page.request.patch(`${base}/status`, { data: { status: "open" } });
  await page.goto(`/${store.slug}`);

  const addItem = async () => {
    await page.getByRole("button", { name: /^Pastel de vento/ }).tap();
    await page.getByRole("dialog").getByRole("button", { name: /^Adicionar/ }).tap();
    await expect(page.getByRole("dialog")).toBeHidden();
  };
  await addItem();
  // The order goes from the open bag: its history entry is left behind.
  await page.getByRole("button", { name: /Ver sacola/ }).tap();
  await page.getByRole("button", { name: "Continuar" }).tap();
  await page.getByLabel("Seu nome").fill("Ana Cliente");
  await page.getByLabel("Celular (WhatsApp)").fill("11987654321");
  await page.getByRole("button", { name: "Continuar" }).tap();
  await page.getByText("Pagar na retirada", { exact: true }).tap();
  await page.getByRole("button", { name: /Fazer pedido/ }).tap();
  await expect(page).toHaveURL(/\/pedido\//);

  // Back to the menu by its link (no reload), then an item added and closed.
  await page.getByRole("link", { name: "Cardápio" }).tap();
  await expect(page).toHaveURL(new RegExp(`/${store.slug}$`));
  await addItem();
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(new RegExp(`/${store.slug}$`));
  await expect(page.getByRole("button", { name: /Ver sacola/ })).toBeVisible();
});
