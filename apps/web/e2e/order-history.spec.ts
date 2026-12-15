import type { Browser, Page } from "@playwright/test";
import { test, expect, signIn } from "./fixtures";
import { API_URL } from "../playwright.config";

const phone = "11912345678";
/** The same phone as WhatsApp ids carry it. */
const waId = "5511912345678";

/** Orders one Pastel de Carne as `name`; returns the API response. */
async function order(page: Page, name: string) {
  await page.goto("/");
  await page.getByRole("button", { name: /^Pastel de Carne, R\$/ }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: /Adicionar/ }).click();
  await page.getByRole("button", { name: /Ver sacola/ }).click();
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByLabel("Seu nome").fill(name);
  await page.getByLabel("Celular (WhatsApp)").fill(phone);
  await page.getByRole("button", { name: "Continuar" }).click();
  const placed = page.waitForResponse((r) => r.url().endsWith("/orders") && r.request().method() === "POST");
  await page.getByText("Pagar na retirada", { exact: true }).click();
  await page.getByRole("button", { name: /Fazer pedido/ }).click();
  const response = await placed;
  const body = await response.json();
  await expect(page).toHaveURL(/\/pedido\//);
  return body.data as { number: number; store: { slug: string } };
}

async function device(browser: Browser) {
  const context = await browser.newContext();
  return context.newPage();
}

const orderCard = (page: Page, number: number) =>
  page.getByRole("article", { name: new RegExp(`Pedido ${number}:`) });

test("with the store's WhatsApp, customers follow an order by writing to it and open their history by proving the phone", async ({
  page,
  browser,
}) => {
  // Four browsers (panel, customer, another phone, a stranger) and the whole flow.
  test.slow();
  await page.setViewportSize({ width: 1280, height: 900 });
  const menu = await (await page.request.get(`${API_URL}/api/v1/public/menu`)).json();
  const storeId = menu.data.store.id as string;

  // The manager connects the number (development fake: no Meta popup).
  await signIn(page);
  await page.goto(`/app/stores/${storeId}?aba=whatsapp`);
  await page.getByRole("button", { name: "Conectar número de teste" }).click();
  await expect(page.getByText("+55 11 90000-0000")).toBeVisible();
  // The customer's message and four notices, free text (no templates); the answer as the customer reads it.
  const notices = page.getByRole("region", { name: "Avisos do pedido" });
  await expect(notices.getByText("Grátis", { exact: true })).toHaveCount(5);
  await notices.getByRole("button", { name: "Ver mensagem" }).first().click();
  await expect(notices.getByText(/Te aviso por aqui como o pedido nº 42/)).toBeVisible();
  // The history's two ways: the free reply and the code.
  const history = page.getByRole("region", { name: "Histórico pelo WhatsApp" });
  await expect(history.getByText("Grátis", { exact: true })).toBeVisible();
  await history.getByRole("button", { name: "Ver mensagem" }).last().click();
  await expect(history.getByText("é seu código de verificação", { exact: false })).toBeVisible();

  // A customer orders; the order page offers the store's chat with the message written.
  const customer = await device(browser);
  const name = `Zap ${Date.now()}`;
  const first = await order(customer, name);
  await expect(customer.getByRole("link", { name: "Acompanhar pelo WhatsApp" })).toHaveAttribute(
    "href",
    "https://wa.me/5511900000000?text=Quero%20acompanhar%20meu%20pedido"
  );
  // Their message, from the order's phone: the order is followed, and the page says so.
  const follow = await customer.request.post(`${API_URL}/api/v1/__e2e/whatsapp/inbound`, {
    data: { slug: first.store.slug, from: waId, text: "Quero acompanhar meu pedido" },
  });
  expect((await follow.json()).followed).toBe(true);
  await expect(customer.getByText("Você vai receber os avisos pelo WhatsApp.")).toBeVisible();

  // The history page offers the sign-in; the code goes by WhatsApp from the phone.
  await customer.goto("/pedidos");
  await expect(orderCard(customer, first.number)).toBeVisible();
  // One tap opens WhatsApp with the message written (wa.me answered here, offline).
  await customer.context().route("https://wa.me/**", (route) => route.fulfill({ body: "WhatsApp" }));
  const opened = customer.waitForEvent("popup");
  await customer.getByRole("button", { name: "Continuar com WhatsApp" }).click();
  const whatsapp = await opened;
  const code = (await customer.getByLabel(/^Código [A-Z0-9]{6}$/).textContent())!.trim();
  await expect.poll(() => whatsapp.url()).toMatch(new RegExp(`^https://wa\\.me/5511900000000\\?text=.*${code}`));
  await whatsapp.close();
  await expect(customer.getByRole("link", { name: "Abrir o WhatsApp" })).toHaveAttribute(
    "href",
    new RegExp(`^https://wa\\.me/5511900000000\\?text=.*${code}`)
  );
  await expect(customer.getByText("Esperando sua mensagem…")).toBeVisible();
  const inbound = await customer.request.post(`${API_URL}/api/v1/__e2e/whatsapp/inbound`, {
    data: { slug: first.store.slug, from: waId, text: `Quero ver meus pedidos. Código: ${code}` },
  });
  expect((await inbound.json()).matched).toBe(true);
  await expect(customer.getByRole("heading", { name: "Conectado pelo WhatsApp" })).toBeVisible();

  // Another phone, nothing ordered on it: a code sent to the number opens the same history.
  const other = await device(browser);
  await other.goto("/pedidos");
  await other.getByRole("button", { name: "Prefiro receber um código" }).click();
  await other.getByLabel("Seu celular (WhatsApp)").fill(phone);
  await other.getByRole("button", { name: "Enviar código" }).click();
  await expect(other.getByText(/Mandamos um código pelo WhatsApp/)).toBeVisible();
  const sent = await other.request.get(`${API_URL}/api/v1/__e2e/whatsapp/login-code`, { params: { phone: waId } });
  await other.getByLabel("Código de 6 dígitos").fill((await sent.json()).code);
  await expect(orderCard(other, first.number)).toBeVisible();

  // "Sair": back to the sign-in, and only this device's (none) orders.
  await other.getByRole("button", { name: "Sair", exact: true }).click();
  await expect(other.getByRole("button", { name: "Continuar com WhatsApp" })).toBeVisible();
  await expect(orderCard(other, first.number)).toHaveCount(0);

  // A device that only knows the phone sees only what it ordered.
  const stranger = await device(browser);
  const strangerOrder = await order(stranger, name);
  await stranger.goto("/pedidos");
  await expect(orderCard(stranger, strangerOrder.number)).toBeVisible();
  await expect(orderCard(stranger, first.number)).toHaveCount(0);

  // The panel lists the answer; then the store disconnects (the other tests run without it).
  await page.reload();
  await expect(page.getByRole("region", { name: "Últimas mensagens" }).getByText("Acompanhar pedido")).toBeVisible();
  await page.getByRole("button", { name: "Desconectar" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Desconectar" }).click();
  await expect(page.getByRole("button", { name: "Conectar número de teste" })).toBeVisible();

  for (const p of [customer, other, stranger]) await p.context().close();
});
