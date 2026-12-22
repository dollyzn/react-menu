import { test, expect, signIn, createStoreViaApi, storeApi, DEMO_STAFF } from "./fixtures";
import { API_URL } from "../playwright.config";

/**
 * Discounts (ADR 0029). The promotion runs on a store of its own: on the
 * demo store it would change the prices other specs check.
 */
test("a promotion and a coupon: created in the panel, on the menu and at checkout", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const store = await createStoreViaApi(page, "Promocoes");
  const api = storeApi(page, store.id);
  const category = await api.post("/categories", { name: "Pastéis" });
  await api.post(`/categories/${category.id}/items`, { name: "Pastel de carne", price: 20 });
  await api.post(`/categories/${category.id}/items`, { name: "Pastel de queijo", price: 18 });
  const base = `${API_URL}/api/v1/stores/${store.id}`;
  await page.request.patch(`${base}/status`, { data: { status: "open" } });
  const { slug } = (await (await page.request.get(base)).json()).data;

  await page.context().clearCookies();
  await signIn(page);
  await page.goto(`/app/stores/${store.id}/promotions`, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Promoções e cupons" })).toBeVisible();

  // A promotion of 25% on the meat pastry, every day, all day.
  await page.getByRole("button", { name: "Nova promoção" }).click();
  const promo = page.getByRole("dialog", { name: "Nova promoção" });
  await promo.getByLabel("Nome").fill("Happy hour");
  await promo.getByLabel("Porcentagem tirada do preço").fill("25");
  await promo.getByPlaceholder("Ex.: Pastel de carne").click();
  await page.getByRole("option", { name: "Pastel de carne" }).click();
  await page.keyboard.press("Escape");
  // The preview shows the menu price it gives.
  await expect(promo.getByText("R$ 15,00")).toBeVisible();
  await promo.getByRole("button", { name: "Criar promoção" }).click();
  await expect(promo).toBeHidden();
  const promoRow = page.getByRole("row", { name: /Happy hour/ });
  await expect(promoRow).toContainText("-25%");
  await expect(promoRow).toContainText("Ativa");

  // A coupon of R$ 3 for orders from R$ 25.
  await page.getByRole("tab", { name: "Cupons" }).click();
  await expect(page).toHaveURL(/aba=cupons/);
  await page.getByRole("button", { name: "Novo cupom" }).click();
  const couponDialog = page.getByRole("dialog", { name: "Novo cupom" });
  await couponDialog.getByLabel("Código").fill("bem-vindo");
  await expect(couponDialog.getByLabel("Código")).toHaveValue("BEM-VINDO");
  await couponDialog.getByRole("button", { name: /Valor em R\$/ }).click();
  await couponDialog.getByLabel("Valor tirado do pedido").fill("300");
  await couponDialog.getByRole("switch", { name: "Pedido mínimo" }).click();
  await couponDialog.getByLabel("Valor do pedido mínimo").fill("2500");
  await couponDialog.getByRole("button", { name: "Criar cupom" }).click();
  await expect(couponDialog).toBeHidden();
  await expect(page.getByRole("row", { name: /BEM-VINDO/ })).toContainText("R$ 3,00 de desconto");

  // The customer sees the promotion on the menu…
  await page.goto(`/${slug}`);
  const card = page.getByRole("button", { name: /^Pastel de carne/ });
  await expect(card).toContainText("R$ 15,00");
  await expect(card).toContainText("R$ 20,00");
  await expect(card).toContainText("-25%");
  await card.click();
  const item = page.getByRole("dialog");
  await item.getByRole("button", { name: "Aumentar quantidade" }).click();
  await item.getByRole("button", { name: /^Adicionar/ }).click();
  await page.getByRole("button", { name: /Ver sacola/ }).click();
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByLabel("Seu nome").fill("Bia Cupom");
  await page.getByLabel("Celular (WhatsApp)").fill(`119${String(Date.now()).slice(-8)}`);
  await page.getByRole("button", { name: "Continuar" }).click();

  // …and the coupon at checkout: a wrong code says so, the right one takes R$ 3 off.
  await page.getByRole("button", { name: /Tem um cupom/ }).click();
  const code = page.getByLabel("Cupom de desconto");
  await code.fill("NAOEXISTE");
  await page.getByRole("button", { name: "Aplicar" }).click();
  await expect(page.getByText("Cupom não encontrado", { exact: false })).toBeVisible();
  await code.fill("bem-vindo");
  // The Enter that confirms a word on a Japanese/Chinese/Korean keyboard
  // (an IME) doesn't apply it; Enter itself does.
  const checks: string[] = [];
  const onRequest = (request: { url(): string; postData(): string | null }) => {
    if (request.url().includes("/quote") && request.postData()?.includes("BEM-VINDO")) checks.push(request.url());
  };
  page.on("request", onRequest);
  await code.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true, bubbles: true });
  // Nothing to wait for when nothing happens: give a check the time to start.
  await page.waitForTimeout(800);
  page.off("request", onRequest);
  expect(checks).toHaveLength(0);
  await code.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "BEM-VINDO aplicado" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Fazer pedido/ })).toContainText("27,00");
  await page.getByText("Pagar na retirada", { exact: true }).click();
  await page.getByRole("button", { name: /Fazer pedido/ }).click();

  await expect(page).toHaveURL(/\/pedido\/[0-9a-f-]{36}$/);
  const summary = page.locator("section").filter({ has: page.getByRole("heading", { name: "Resumo" }) });
  await expect(summary.getByText("Happy hour")).toBeVisible();
  await expect(summary).toContainText("BEM-VINDO");
  await expect(summary).toContainText("−R$ 3,00");
  await expect(summary).toContainText("R$ 27,00");
});

test("POS: the attendant's discount stays within the store's limit; the board gives one before receiving", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const customer = `Desconto ${Date.now() % 100000}`;
  await signIn(page, DEMO_STAFF.attendant);
  await page.getByRole("link", { name: "Novo pedido" }).first().click();
  await expect(page).toHaveURL(/\/pos$/);
  await page.getByRole("button", { name: /^Pastel de Carne R\$/ }).click();
  if (await page.getByRole("dialog").isVisible()) await page.getByRole("dialog").getByRole("button", { name: /Adicionar/ }).click();
  await page.getByRole("combobox", { name: "Nome do cliente" }).fill(customer);

  // The demo store lets attendants give up to 10%: more is refused before it is sent.
  await page.getByRole("button", { name: "Desconto ou cupom" }).click();
  const dialog = page.getByRole("dialog", { name: "Desconto ou cupom" });
  await expect(dialog).toContainText("Você pode dar até 10%");
  await dialog.getByRole("button", { name: "20%", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Aplicar" })).toBeDisabled();
  await dialog.getByRole("button", { name: "10%", exact: true }).click();
  await dialog.getByRole("button", { name: "Cliente fiel" }).click();
  await dialog.getByRole("button", { name: "Aplicar" }).click();
  await expect(dialog).toBeHidden();

  const ticket = page.getByRole("complementary", { name: "Comanda" });
  await expect(ticket).toContainText("Desconto 10%");
  await expect(ticket).toContainText("Cliente fiel");

  // Sent paid: the order keeps the discount.
  await ticket.getByRole("group", { name: "Enviar pago em" }).getByRole("button", { name: "Pix" }).click();
  const confirm = page.getByRole("dialog", { name: "Enviar o pedido pago" });
  await confirm.getByRole("button", { name: "Enviar · Pix" }).click();
  const sent = await page.getByText(/Pedido #\d+ enviado · pago no Pix/).textContent();
  const number = sent!.match(/#(\d+)/)![1];

  await page.goto(page.url().replace(/\/pos$/, "/orders"));
  const card = page.getByRole("article", { name: `Pedido ${number} de ${customer}` });
  await expect(card).toContainText("com desconto de");

  // A second one, to receive at pickup: "Dar desconto" on the board, before receiving.
  await page.goto(page.url().replace(/\/orders$/, "/pos"));
  await page.getByRole("button", { name: /^Pastel de Carne R\$/ }).click();
  if (await page.getByRole("dialog").isVisible()) await page.getByRole("dialog").getByRole("button", { name: /Adicionar/ }).click();
  const second = `${customer} B`;
  await page.getByRole("combobox", { name: "Nome do cliente" }).fill(second);
  await page.getByRole("button", { name: "Enviar e receber depois" }).click();
  await page.getByRole("button", { name: /^Receber na retirada/ }).click();
  await page.getByRole("button", { name: "Enviar · receber na retirada" }).click();
  const unpaid = await page.getByText(/Pedido #\d+ enviado · receber depois/).textContent();
  const unpaidNumber = unpaid!.match(/#(\d+)/)![1];

  await page.goto(page.url().replace(/\/pos$/, "/orders"));
  const unpaidCard = page.getByRole("article", { name: `Pedido ${unpaidNumber} de ${second}` });
  await unpaidCard.getByRole("button", { name: `Mais ações do pedido ${unpaidNumber}` }).click();
  await page.getByRole("menuitem", { name: "Dar desconto" }).click();
  const boardDialog = page.getByRole("dialog", { name: `Desconto no pedido #${unpaidNumber}` });
  await boardDialog.getByRole("button", { name: "5%", exact: true }).click();
  await boardDialog.getByRole("button", { name: "Aplicar" }).click();
  await expect(page.getByText(new RegExp(`Pedido #${unpaidNumber} agora custa R\\$`))).toBeVisible();
  await expect(unpaidCard).toContainText("com desconto de");
});

test("POS: a discount on one line and a surcharge go with the order; the board adds a value before receiving", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const customer = `Adicional ${Date.now() % 100000}`;
  await signIn(page, DEMO_STAFF.attendant);
  await page.getByRole("link", { name: "Novo pedido" }).first().click();
  await expect(page).toHaveURL(/\/pos$/);
  await page.getByRole("button", { name: /^Pastel de Carne R\$/ }).click();
  if (await page.getByRole("dialog").isVisible()) await page.getByRole("dialog").getByRole("button", { name: /Adicionar/ }).click();
  await page.getByRole("combobox", { name: "Nome do cliente" }).fill(customer);
  const ticket = page.getByRole("complementary", { name: "Comanda" });

  // R$ 1 off the pastel, within the attendant's limit.
  await ticket.getByRole("button", { name: "Dar desconto em Pastel de Carne" }).click();
  const line = page.getByRole("dialog", { name: "Desconto em Pastel de Carne" });
  await expect(line).toContainText("você ainda pode dar");
  await line.getByRole("button", { name: "Valor em R$" }).click();
  await line.getByRole("button", { name: "R$ 1,00", exact: true }).click();
  await line.getByRole("button", { name: "Aplicar" }).click();
  await expect(line).toBeHidden();
  await expect(ticket).toContainText("Desconto −R$ 1,00");

  // R$ 2 for the packaging, on top.
  await ticket.getByRole("button", { name: "Adicional" }).click();
  const extra = page.getByRole("dialog", { name: "Adicional" });
  await extra.getByRole("button", { name: "Valor em R$" }).click();
  await extra.getByRole("button", { name: "R$ 2,00", exact: true }).click();
  await extra.getByRole("button", { name: "Embalagem" }).click();
  await extra.getByRole("button", { name: "Aplicar" }).click();
  await expect(extra).toBeHidden();
  await expect(ticket).toContainText("Embalagem");
  await expect(ticket).toContainText("+R$ 2,00");

  await ticket.getByRole("group", { name: "Enviar pago em" }).getByRole("button", { name: "Pix" }).click();
  await page.getByRole("dialog", { name: "Enviar o pedido pago" }).getByRole("button", { name: "Enviar · Pix" }).click();
  const sent = await page.getByText(/Pedido #\d+ enviado · pago no Pix/).textContent();
  const number = sent!.match(/#(\d+)/)![1];

  await page.goto(page.url().replace(/\/pos$/, "/orders"));
  const card = page.getByRole("article", { name: `Pedido ${number} de ${customer}` });
  await expect(card).toContainText("com desconto de");
  await expect(card).toContainText("com adicional de");

  // One to receive at pickup: "Adicionar valor" on the board.
  await page.goto(page.url().replace(/\/orders$/, "/pos"));
  await page.getByRole("button", { name: /^Pastel de Carne R\$/ }).click();
  if (await page.getByRole("dialog").isVisible()) await page.getByRole("dialog").getByRole("button", { name: /Adicionar/ }).click();
  const second = `${customer} B`;
  await page.getByRole("combobox", { name: "Nome do cliente" }).fill(second);
  await page.getByRole("button", { name: "Enviar e receber depois" }).click();
  await page.getByRole("button", { name: /^Receber na retirada/ }).click();
  await page.getByRole("button", { name: "Enviar · receber na retirada" }).click();
  const unpaid = await page.getByText(/Pedido #\d+ enviado · receber depois/).textContent();
  const unpaidNumber = unpaid!.match(/#(\d+)/)![1];

  await page.goto(page.url().replace(/\/pos$/, "/orders"));
  const unpaidCard = page.getByRole("article", { name: `Pedido ${unpaidNumber} de ${second}` });
  await unpaidCard.getByRole("button", { name: `Mais ações do pedido ${unpaidNumber}` }).click();
  await page.getByRole("menuitem", { name: "Adicionar valor" }).click();
  const boardDialog = page.getByRole("dialog", { name: `Adicional no pedido #${unpaidNumber}` });
  await boardDialog.getByRole("button", { name: "10%", exact: true }).click();
  await boardDialog.getByRole("button", { name: "Taxa de serviço" }).click();
  await boardDialog.getByRole("button", { name: "Aplicar" }).click();
  await expect(page.getByText(new RegExp(`Pedido #${unpaidNumber} agora custa R\\$`))).toBeVisible();
  await expect(unpaidCard).toContainText("com adicional de");
});

test("leve 3, pague 2 and a coupon for one category: created in the panel, in the bag and at checkout", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const store = await createStoreViaApi(page, "Leve3");
  const api = storeApi(page, store.id);
  const pastries = await api.post("/categories", { name: "Pastéis" });
  const drinks = await api.post("/categories", { name: "Bebidas" });
  await api.post(`/categories/${pastries.id}/items`, { name: "Pastel de carne", price: 20 });
  await api.post(`/categories/${pastries.id}/items`, { name: "Pastel de queijo", price: 18 });
  await api.post(`/categories/${drinks.id}/items`, { name: "Coca-Cola", price: 6 });
  const base = `${API_URL}/api/v1/stores/${store.id}`;
  await page.request.patch(`${base}/status`, { data: { status: "open" } });
  const { slug } = (await (await page.request.get(base)).json()).data;

  await page.context().clearCookies();
  await signIn(page);
  await page.goto(`/app/stores/${store.id}/promotions`, { timeout: 30_000 });

  // "Leve 3, pague 2" on the pastries.
  await page.getByRole("button", { name: "Nova promoção" }).click();
  const promo = page.getByRole("dialog", { name: "Nova promoção" });
  await promo.getByLabel("Nome").fill("Leve 3, pague 2");
  await promo.getByRole("button", { name: "Leve N, pague M" }).click();
  await expect(promo).toContainText("a cada 3, a mais barata sai de graça");
  await promo.getByPlaceholder("Ex.: Pastéis salgados").click();
  await page.getByRole("option", { name: "Pastéis" }).click();
  await page.keyboard.press("Escape");
  await promo.getByRole("button", { name: "Criar promoção" }).click();
  await expect(promo).toBeHidden();
  await expect(page.getByRole("row", { name: /Leve 3, pague 2/ })).toContainText("Ativa");

  // Half off the drinks only.
  await page.getByRole("tab", { name: "Cupons" }).click();
  await page.getByRole("button", { name: "Novo cupom" }).click();
  const couponDialog = page.getByRole("dialog", { name: "Novo cupom" });
  await couponDialog.getByLabel("Código").fill("BEBIDA");
  await couponDialog.getByLabel("Porcentagem do pedido").fill("50");
  await couponDialog.getByRole("switch", { name: "Só em alguns itens" }).click();
  await couponDialog.getByPlaceholder("Ex.: Bebidas").click();
  await page.getByRole("option", { name: "Bebidas" }).click();
  await page.keyboard.press("Escape");
  await couponDialog.getByRole("button", { name: "Criar cupom" }).click();
  await expect(couponDialog).toBeHidden();
  await expect(page.getByRole("row", { name: /BEBIDA/ })).toContainText("em alguns itens");

  // The menu shows it; the bag takes the cheapest pastry off.
  await page.goto(`/${slug}`);
  const meat = page.getByRole("button", { name: /^Pastel de carne/ });
  await expect(meat).toContainText("Leve 3, pague 2");
  const add = async (name: RegExp, times = 1) => {
    await page.getByRole("button", { name }).click();
    const item = page.getByRole("dialog");
    for (let i = 1; i < times; i++) await item.getByRole("button", { name: "Aumentar quantidade" }).click();
    await item.getByRole("button", { name: /^Adicionar/ }).click();
    await expect(item).toBeHidden();
  };
  await add(/^Pastel de carne/, 2);
  await add(/^Pastel de queijo/);
  await add(/^Coca-Cola/);
  await page.getByRole("button", { name: /Ver sacola/ }).click();
  const bag = page.getByRole("dialog");
  await expect(bag).toContainText("Leve 3, pague 2");
  await expect(bag).toContainText("−R$ 18,00");
  await expect(bag).toContainText("R$ 46,00");
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByLabel("Seu nome").fill("Leo Leve");
  await page.getByLabel("Celular (WhatsApp)").fill(`119${String(Date.now()).slice(-8)}`);
  await page.getByRole("button", { name: "Continuar" }).click();

  // The coupon counts only the drink: 50% of R$ 6.
  await page.getByRole("button", { name: /Tem um cupom/ }).click();
  await page.getByLabel("Cupom de desconto").fill("bebida");
  await page.getByRole("button", { name: "Aplicar" }).click();
  await expect(page.getByRole("status").filter({ hasText: "BEBIDA aplicado" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Fazer pedido/ })).toContainText("43,00");
  await page.getByText("Pagar na retirada", { exact: true }).click();
  await page.getByRole("button", { name: /Fazer pedido/ }).click();

  await expect(page).toHaveURL(/\/pedido\/[0-9a-f-]{36}$/);
  const summary = page.locator("section").filter({ has: page.getByRole("heading", { name: "Resumo" }) });
  await expect(summary).toContainText("Leve 3, pague 2 · −R$ 18,00");
  await expect(summary).toContainText("R$ 43,00");

  // The POS works it out the same way: the amount it sends is the API's.
  await page.goto(`/app/stores/${store.id}/pos`);
  for (const name of [/^Pastel de carne R\$/, /^Pastel de carne R\$/, /^Pastel de queijo R\$/]) {
    await page.getByRole("button", { name }).click();
  }
  const ticket = page.getByRole("complementary", { name: "Comanda" });
  await expect(ticket).toContainText("Leve 3, pague 2 −R$ 18,00");
  await ticket.getByRole("group", { name: "Enviar pago em" }).getByRole("button", { name: "Pix" }).click();
  await page.getByRole("dialog", { name: "Enviar o pedido pago" }).getByRole("button", { name: "Enviar · Pix" }).click();
  await expect(page.getByText(/Pedido #\d+ enviado · pago no Pix/)).toBeVisible();
});

test("POS on a phone: a discount in R$ typed by hand, applied from the ticket's drawer", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, DEMO_STAFF.attendant);
  await page.goto(page.url().replace(/\/orders$/, "/pos"));

  await page.getByRole("button", { name: /^Pastel de Carne R\$/ }).click();
  if (await page.getByRole("dialog").isVisible()) await page.getByRole("dialog").getByRole("button", { name: /Adicionar/ }).click();
  await page.getByRole("button", { name: /Comanda \(1\)/ }).click();
  const drawer = page.getByRole("dialog", { name: "Comanda" });
  await drawer.getByRole("button", { name: "Desconto ou cupom" }).click();

  const dialog = page.getByRole("dialog", { name: "Desconto ou cupom" });
  await dialog.getByRole("button", { name: "Valor em R$" }).click();
  // The field has the whole width, inside the screen, beside no quick value.
  const field = dialog.getByRole("textbox", { name: "Valor do desconto" });
  await expect(field).toHaveAttribute("placeholder", "R$ 0,00");
  const box = (await field.boundingBox())!;
  expect(box.width).toBeGreaterThan(250);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  await field.pressSequentially("50");
  await expect(field).toHaveValue(/^R\$\s0,50$/);
  await expect(dialog).toContainText(/−R\$\s0,50/);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/pos-discount-amount.png` });
  await dialog.getByRole("button", { name: "Aplicar" }).click();
  await expect(dialog).toBeHidden();

  // The ticket's drawer, still open under it, shows the discount (it re-rendered forever: React #301).
  await expect(drawer).toContainText("Desconto");
  await expect(drawer).toContainText(/−R\$\s0,50/);
  await expect(page.getByText("Algo deu errado")).toHaveCount(0);
});
