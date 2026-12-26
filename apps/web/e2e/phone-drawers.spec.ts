import type { Page } from "@playwright/test";
import { test, expect, signIn, createStoreViaApi, storeApi } from "./fixtures";
import { API_URL } from "../playwright.config";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

/** A store of its own with one item (the demo store's menu is changed by other specs). */
async function storeWithItem(page: Page, name: string) {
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

test.describe("POS on a phone: adding to an order in the queue", () => {
  const FAKE_TERMINAL = "FAKE_POINT__TESTE";

  /** A store with an order waiting, on its board, and how its menu's "Adicionar itens" opens the POS. */
  async function orderToAddTo(page: Page, name: string) {
    const store = await storeWithItem(page, name);
    const menu = (await (await page.request.get(`${API_URL}/api/v1/public/menu/${store.slug}?preview=1`)).json()).data;
    const item = menu.categories[0].items[0] as { id: string };
    const order = (await storeApi(page, store.id).post("/orders", {
      customer: { name: "Quer mais" },
      counterMethod: "cash",
      lines: [{ itemId: item.id, quantity: 1 }],
    })) as { id: string; number: number };
    await page.context().clearCookies();
    await signIn(page);
    await page.goto(`/app/stores/${store.id}/orders`, { timeout: 30_000 });

    const ticket = page.getByRole("dialog", { name: "Comanda" });
    const adding = ticket.getByText(`Adicionando ao pedido #${order.number}`);
    const openTicket = async () => {
      await page.getByRole("button", { name: /^Pastel de vento R\$/ }).tap();
      await page.getByRole("button", { name: /Comanda \(\d+\)/ }).tap();
      await expect(ticket).toBeVisible();
    };
    const addItem = async () => {
      await page.getByRole("button", { name: `Mais ações do pedido ${order.number}` }).tap();
      await page.getByRole("menuitem", { name: "Adicionar itens" }).tap();
      await expect(page).toHaveURL(/\/pos\?pedido=/);
      await openTicket();
      await expect(adding).toBeVisible();
    };
    return { store, order, ticket, adding, openTicket, addItem };
  }

  /** An item with an add-on: its card opens the customizer (a drawer). */
  async function addItemWithAddon(page: Page, store: { id: string; slug: string }) {
    const [category] = (await (await page.request.get(`${API_URL}/api/v1/public/menu/${store.slug}?preview=1`)).json())
      .data.categories;
    const addon = await storeApi(page, store.id).post("/addons", { name: "Queijo", price: 2 });
    await storeApi(page, store.id).post(`/categories/${category.id}/items`, {
      name: "Pastel com queijo",
      price: 12,
      addonIds: [addon.id],
    });
  }

  for (const method of ["Dinheiro", "Pix", "Crédito", "Débito", null]) {
    test(`${method ? `paid in ${method}` : "left to receive"}, it goes back to the board`, async ({ page }) => {
      const { order, ticket, addItem } = await orderToAddTo(page, "Adicionar");
      await addItem();
      if (method) {
        await ticket.getByRole("group", { name: "Adicionar pago em" }).getByRole("button", { name: method }).tap();
        const paying = page.getByRole("dialog", { name: `Adicionar ao pedido #${order.number}` });
        if (method === "Dinheiro") {
          await paying.getByRole("textbox", { name: "Valor recebido em dinheiro" }).fill("1000");
        }
        await paying.getByRole("button", { name: new RegExp(`^Adicionar · ${method}`) }).tap();
      } else {
        await ticket.getByRole("button", { name: "Adicionar e receber depois" }).tap();
      }
      await expect(page.getByText(new RegExp(`^Adicionado ao pedido #${order.number}`))).toBeVisible();
      // The drawers stepping back over their history entries used to drop this navigation:
      // the POS stayed on the order, and the next ticket was added to it too.
      await expect(page).toHaveURL(/\/orders$/);
      await page.waitForTimeout(500);
      await expect(page).toHaveURL(/\/orders$/);
      await expect(page.getByRole("article").filter({ hasText: `#${order.number}` })).toBeVisible();
    });
  }

  test("on the card machine, the next ticket is a new order", async ({ page }) => {
    const { store, order, ticket, adding, openTicket, addItem } = await orderToAddTo(page, "Adicionar maquininha");
    await storeApi(page, store.id).post("/point/terminals", { terminalId: FAKE_TERMINAL, name: "Caixa" });
    await page.reload();
    await addItem();
    await ticket.getByRole("button", { name: "Adicionar e cobrar na maquininha" }).tap();
    const charging = page.getByRole("dialog", { name: /Cobrar/ });
    await charging.getByRole("button", { name: /^Cobrar R\$/ }).tap();
    await expect(charging).toHaveAccessibleName(`Cobrar pedido #${order.number}`);
    // Back doesn't close it, nor brings the order back to the address (a reload would add to it).
    await page.goBack();
    await page.waitForTimeout(500);
    await expect(charging).toBeVisible();
    await expect(page).toHaveURL(/\/pos$/);
    await charging.getByRole("button", { name: "Simular aprovação" }).tap();
    await charging.getByRole("button", { name: "Concluir" }).tap();
    await expect(charging).toBeHidden();
    await expect(page).toHaveURL(/\/pos$/);
    await openTicket();
    await expect(adding).toBeHidden();
    await expect(ticket.getByRole("combobox", { name: "Nome do cliente" })).toBeVisible();
    // Back closes the ticket, then leaves the POS: never into the order again.
    await page.goBack();
    await expect(ticket).toBeHidden();
    await expect(page).toHaveURL(/\/pos$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/orders$/);
  });

  test("left with the X, back closes the ticket without adding again", async ({ page }) => {
    const { ticket, adding, addItem } = await orderToAddTo(page, "Adicionar parar");
    await addItem();
    await ticket.getByRole("button", { name: "Parar de adicionar ao pedido" }).tap();
    await expect(adding).toBeHidden();
    await expect(ticket).toBeVisible();
    // A new order's line takes a discount: closing the drawers doesn't lose it.
    await ticket.getByRole("button", { name: "Dar desconto em Pastel de vento" }).tap();
    const discount = page.getByRole("dialog", { name: "Desconto em Pastel de vento" });
    await discount.getByRole("button", { name: "Valor em R$" }).tap();
    await discount.getByRole("textbox", { name: "Valor do desconto" }).pressSequentially("200");
    await discount.getByRole("textbox", { name: "Valor do desconto" }).press("Enter");
    await expect(discount).toBeHidden();
    await expect(ticket).toContainText(/Desconto −R\$\s2,00/);
    await page.goBack();
    await expect(ticket).toBeHidden();
    await expect(page).toHaveURL(/\/pos$/);
    await page.getByRole("button", { name: /Comanda \(1\)/ }).tap();
    await expect(ticket).toBeVisible();
    await expect(ticket).toContainText(/Desconto −R\$\s2,00/);
    await expect(adding).toBeHidden();
  });

  test("left with the X, a reload with the ticket open doesn't add again", async ({ page }) => {
    const { ticket, adding, addItem, openTicket } = await orderToAddTo(page, "Adicionar recarregar");
    await addItem();
    await ticket.getByRole("button", { name: "Parar de adicionar ao pedido" }).tap();
    await expect(adding).toBeHidden();
    await expect(page).toHaveURL(/\/pos$/);
    await page.reload();
    await openTicket();
    await expect(adding).toBeHidden();
  });

  test("an item picked while the others were being added stays, on a new order", async ({ page }) => {
    const { store, order, ticket, adding, addItem } = await orderToAddTo(page, "Adicionar enquanto");
    await addItemWithAddon(page, store);
    await page.reload();
    await addItem();
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route(new RegExp(`/orders/${order.id}/items$`), async (route) => {
      await held;
      await route.continue();
    });
    await ticket.getByRole("button", { name: "Adicionar e receber depois" }).tap();
    await page.goBack();
    await expect(ticket).toBeHidden();
    await page.getByRole("button", { name: /^Pastel com queijo R\$/ }).tap();
    const picking = page.getByRole("dialog", { name: "Pastel com queijo" });
    await expect(picking).toBeVisible();
    answer();
    await expect(page.getByText(new RegExp(`^Adicionado ao pedido #${order.number}`))).toBeVisible();
    await picking.getByRole("button", { name: /^Adicionar/ }).tap();
    await expect(page).toHaveURL(/\/pos$/);
    await page.getByRole("button", { name: /Comanda \(1\)/ }).tap();
    await expect(ticket).toContainText("Pastel com queijo");
    await expect(adding).toBeHidden();
  });

  test("an item picked while the board loads stays, on a new order", async ({ page }) => {
    const { store, order, ticket, adding, openTicket, addItem } = await orderToAddTo(page, "Adicionar lento");
    await addItemWithAddon(page, store);
    await page.reload();
    await addItem();
    // The board never comes: a very slow connection.
    await page.route(new RegExp(`/stores/${store.id}/orders\\?.*_rsc=`), () => {});
    await ticket.getByRole("button", { name: "Adicionar e receber depois" }).tap();
    await expect(page.getByText(new RegExp(`^Adicionado ao pedido #${order.number}`))).toBeVisible();
    await expect(ticket).toBeHidden();
    await page.getByRole("button", { name: /^Pastel com queijo R\$/ }).tap();
    const picking = page.getByRole("dialog", { name: "Pastel com queijo" });
    // By keyboard: Next's "Rendering" badge (development only) sits over the button.
    await picking.getByRole("button", { name: /^Adicionar/ }).press("Enter");
    await expect(picking).toBeHidden();
    await openTicket();
    await expect(adding).toBeHidden();
    await expect(ticket.getByRole("combobox", { name: "Nome do cliente" })).toBeVisible();
    await expect(page).toHaveURL(/\/pos$/);
    // No entry with the order is left under the drawers: back closes the ticket, then leaves the POS.
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.goBack();
    await expect(ticket).toBeHidden();
    await expect(page).toHaveURL(/\/pos$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/orders$/);
  });

  test("the card machine's drawer doesn't follow the finger, wherever the drag starts", async ({ page }) => {
    const { store, ticket, addItem } = await orderToAddTo(page, "Adicionar arrastar");
    await storeApi(page, store.id).post("/point/terminals", { terminalId: FAKE_TERMINAL, name: "Caixa" });
    await page.reload();
    await addItem();
    await ticket.getByRole("button", { name: "Adicionar e cobrar na maquininha" }).tap();
    const charging = page.getByRole("dialog", { name: /Cobrar/ });
    await expect(charging).toBeVisible();
    await page.waitForTimeout(700); // it slides in
    const at = (await charging.boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    // On its content, on its top edge and just above it (how a sheet is grabbed).
    for (const start of [at.y + 60, at.y + 1, at.y - 8]) {
      const touch = (type: "touchStart" | "touchMove", y: number) =>
        cdp.send("Input.dispatchTouchEvent", { type, touchPoints: [{ x: 195, y }] });
      await touch("touchStart", start);
      for (let moved = 10; moved <= 200; moved += 10) await touch("touchMove", start + moved);
      expect.soft((await charging.boundingBox())!.y, `dragged from ${start - at.y}px`).toBe(at.y);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.waitForTimeout(600);
      await expect(charging).toBeVisible();
    }
  });
});
