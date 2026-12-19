import type { APIRequestContext } from "@playwright/test";
import { test, expect, signIn, createStoreViaApi, storeApi } from "./fixtures";
import { API_URL } from "../playwright.config";

const waId = "5511987654321";

type Sent = { to: string; body: { type: string; text?: { body: string }; interactive?: Record<string, unknown> } };

/** A customer's message reaching the store's number (the e2e hook runs the attendant's turn inline). */
async function inbound(request: APIRequestContext, slug: string, text: string) {
  const response = await request.post(`${API_URL}/api/v1/__e2e/whatsapp/inbound`, {
    data: { slug, from: waId, text, name: "Cliente Zap" },
  });
  expect(response.ok()).toBe(true);
}

async function sentTo(request: APIRequestContext) {
  const response = await request.get(`${API_URL}/api/v1/__e2e/whatsapp/sent`, { params: { phone: waId } });
  return ((await response.json()).messages as Sent[]).map((message) => JSON.stringify(message.body));
}

test("the WhatsApp attendant answers customers and hands a conversation over to the team", async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 900 });
  const store = await createStoreViaApi(page, "Zap Atendimento");
  // Something on the menu: its picture is the cover and a page of items.
  const api = storeApi(page, store.id);
  // Open: asking for a person then says someone was called (closed, it says when they answer).
  await page.request.patch(`${API_URL}/api/v1/stores/${store.id}/status`, { data: { status: "open" } });
  const category = await api.post("/categories", { name: "Pastéis" });
  await api.post(`/categories/${category.id}/items`, { name: "Pastel de carne", price: 12 });

  // The manager connects the test number and turns the attendant on.
  await signIn(page);
  await page.goto(`/app/stores/${store.id}?aba=whatsapp`);
  await page.getByRole("button", { name: "Conectar número de teste" }).click();
  const attendant = page.getByRole("region", { name: "Atendimento automático" });
  await expect(attendant).toBeVisible();
  // Without an assistant model the AI can't be turned on: answers by rules.
  await expect(attendant.getByRole("switch", { name: "Montar pedidos com IA" })).toBeDisabled();
  const saved = page.waitForResponse((r) => r.url().endsWith("/whatsapp/settings") && r.request().method() === "PUT");
  await attendant.getByRole("switch", { name: "Ligar o atendimento automático" }).click();
  await saved;
  await expect(attendant.getByRole("switch", { name: "Ligar o atendimento automático" })).toBeChecked();

  // A greeting gets the welcome with its buttons; asking for a person hands it over.
  await inbound(page.request, store.slug, "Oi, boa noite");
  await expect.poll(async () => (await sentTo(page.request)).some((body) => body.includes("Ver cardápio"))).toBe(true);
  await inbound(page.request, store.slug, "quero falar com um atendente");
  await expect
    .poll(async () => (await sentTo(page.request)).some((body) => body.includes("chamei alguém da equipe")))
    .toBe(true);

  // Conversas: the inbox lists it waiting for someone and unread. No other
  // test opens it, so the dev server compiles the route on this click (over
  // 4 s on CI) before the address changes.
  await attendant.getByRole("link", { name: "Ver conversas" }).click();
  await expect(page).toHaveURL(/\/conversations$/, { timeout: 30_000 });
  const inbox = page.getByRole("region", { name: "Lista de conversas" });
  await inbox.getByRole("button", { name: /^Esperando/ }).click();
  await expect(page).toHaveURL(/filtro=esperando/);
  // The row (its menu's button beside it names the customer too).
  const row = inbox.getByRole("listitem").filter({ hasText: "Cliente Zap" }).getByRole("button").first();
  await expect(row).toContainText(/Esperando há (menos de 1|\d+) min/);
  await expect(row).toContainText("Não lida");
  await row.click();

  // The thread shows both sides; opening it reads it.
  const conversation = page.getByRole("region", { name: "Conversa", exact: true });
  await expect(conversation.getByRole("heading", { name: "Cliente Zap" })).toBeVisible();
  const messages = conversation.getByRole("log", { name: "Mensagens" });
  await expect(messages.getByText("quero falar com um atendente")).toBeVisible();
  await expect(messages.getByText(/chamei alguém da equipe/)).toBeVisible();
  await expect(row).not.toContainText("Não lida");

  // A person answers from the panel, through the store's number.
  await conversation.getByRole("textbox", { name: "Resposta ao cliente" }).fill("Oi! Aqui é da loja, já te ajudo.");
  await conversation.getByRole("button", { name: "Enviar mensagem" }).click();
  await expect(messages.getByText("Oi! Aqui é da loja, já te ajudo.")).toBeVisible();
  await expect
    .poll(async () => (await sentTo(page.request)).some((body) => body.includes("Aqui é da loja")))
    .toBe(true);

  // Answering one message: "Responder" on it, the bar over the field, the quote on the bubble.
  const asked = messages.locator('[id^="mensagem-"]').filter({ hasText: "quero falar com um atendente" });
  await asked.hover();
  await asked.getByRole("button", { name: "Responder" }).click();
  const composer = conversation.getByRole("textbox", { name: "Resposta ao cliente" });
  await expect(composer).toBeFocused();
  await expect(conversation.getByText("Respondendo a Cliente Zap")).toBeVisible();
  await composer.fill("Já vou te atender!");
  await composer.press("Enter");
  await expect(conversation.getByText("Respondendo a Cliente Zap")).toBeHidden();
  await expect(
    messages.getByRole("button", { name: "Ir para a mensagem respondida: quero falar com um atendente" })
  ).toBeVisible();
  await expect
    .poll(async () => (await sentTo(page.request)).some((body) => body.includes("Já vou te atender") && body.includes('"context"')))
    .toBe(true);

  // The menu goes as one carousel of its pages, each opening the gallery on the page tapped.
  await conversation.getByRole("button", { name: "Enviar cardápio" }).click();
  await expect
    .poll(async () => (await sentTo(page.request)).filter((body) => body.includes('"carousel"')).length)
    .toBeGreaterThan(0);
  const carousel = messages.getByRole("group", { name: "Páginas do cardápio" }).last();
  await expect(carousel.getByRole("link", { name: "Ver cardápio" })).toHaveCount(2);
  await carousel.getByRole("button", { name: "Abrir a página 1 do cardápio" }).click();
  const viewer = page.getByRole("dialog");
  await expect(viewer.getByRole("heading", { name: "Cardápio · página 1 de 2" })).toBeVisible();
  await viewer.getByRole("button", { name: "Próxima página" }).click();
  await expect(viewer.getByRole("heading", { name: "Cardápio · página 2 de 2" })).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Ver a página 2" })).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByRole("heading", { name: "Cardápio · página 1 de 2" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();

  // The customer's panel gives it back to the bot.
  const details = page.getByRole("complementary", { name: "Dados do contato" });
  await expect(details.getByRole("link", { name: "Abrir no WhatsApp" })).toHaveAttribute(
    "href",
    `https://wa.me/${waId}`
  );
  await details.getByRole("button", { name: "Devolver ao automático" }).click();
  await expect(details.getByRole("button", { name: "Assumir a conversa" })).toBeVisible();
  await expect(conversation.getByText("Automático", { exact: true })).toBeVisible();

  // The rail swaps the contact for Pipo, who reads the conversation (the scripted model) and
  // offers answers: one goes to the reply box, to be edited. Then the panel closes.
  const rail = conversation.getByRole("toolbar", { name: "Painéis da conversa" });
  await rail.getByRole("button", { name: "Pipo" }).click();
  const pipo = page.getByRole("complementary", { name: "Pipo" });
  await expect(pipo.getByRole("region", { name: "Resumo" })).toContainText("quero falar com um atendente");
  await pipo.getByRole("button", { name: /Quer que eu te mande o cardápio/ }).click();
  const reply = conversation.getByRole("textbox", { name: "Resposta ao cliente" });
  await expect(reply).toHaveValue("Quer que eu te mande o cardápio com os preços de agora?");
  await expect(reply).toBeFocused();
  await pipo.getByRole("button", { name: "Fechar painel" }).click();
  await expect(pipo).toBeHidden();
  await expect(rail.getByRole("button", { name: "Dados do contato" })).toHaveAttribute("aria-pressed", "false");
  await rail.getByRole("button", { name: "Dados do contato" }).click();
  await expect(details.getByText("Na loja")).toBeVisible();

  // Back with the bot, the menu asked again right after it went: its categories in a list,
  // whose choices the panel shows.
  await inbound(page.request, store.slug, "manda o cardápio");
  const categories = messages.getByRole("button", { name: "Ver categorias" });
  await expect(categories).toBeVisible();
  await categories.click();
  await expect(page.getByRole("dialog").getByText("Pastéis")).toBeVisible();
  await page.keyboard.press("Escape");

  // A voice note plays in our own controls: no <audio> in the page (speed extensions add
  // theirs to every one). The fake file can't be played: it says so, with nothing to download.
  const voice = await page.request.post(`${API_URL}/api/v1/__e2e/whatsapp/inbound`, {
    data: { slug: store.slug, from: waId, audio: "tem pastel de queijo?", name: "Cliente Zap" },
  });
  expect(voice.ok()).toBe(true);
  await expect(messages.getByRole("slider", { name: "Posição do áudio" })).toBeVisible();
  await expect(messages.getByText("Não deu para tocar este áudio")).toBeVisible();
  await expect(messages.getByRole("link", { name: "Baixar áudio" })).toHaveCount(0);
  await expect(page.locator("audio")).toHaveCount(0);

  // Sending goes to the end and holds it, like WhatsApp, even read from the top.
  await page.setViewportSize({ width: 1280, height: 600 });
  const thread = conversation.getByRole("region", { name: "Mensagens da conversa" });
  const fromEnd = () => thread.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  await expect.poll(() => thread.evaluate((el) => el.scrollHeight > el.clientHeight + 200)).toBe(true);
  // Up to the top with the wheel, as a person would: the scroller lets go of
  // the end only on a gesture. A scrollTo() during the scroll it makes to the
  // end after a new message (the voice note) is taken back to the end.
  await thread.hover();
  await page.mouse.wheel(0, -(await thread.evaluate((el) => el.scrollHeight)));
  await expect.poll(fromEnd).toBeGreaterThan(200);
  const field = conversation.getByRole("textbox", { name: "Resposta ao cliente" });
  await field.fill("Até já!");
  await field.press("Enter");
  await expect(messages.getByText("Até já!")).toBeVisible();
  await expect.poll(fromEnd).toBeLessThanOrEqual(24);
  // A customer's message then comes in view on its own.
  await inbound(page.request, store.slug, "obrigado");
  await expect(messages.getByText("obrigado", { exact: true })).toBeInViewport();

  // The header's menu archives it: it closes and leaves the inbox, "Arquivadas" keeps it.
  await page.setViewportSize({ width: 1280, height: 900 });
  await inbox.getByRole("button", { name: /^Todas/ }).click();
  await conversation.getByRole("button", { name: "Mais ações da conversa" }).click();
  await page.getByRole("menuitem", { name: "Arquivar" }).click();
  await expect(conversation).toBeHidden();
  await expect(page.getByText("Conversa arquivada")).toBeVisible();
  const zap = inbox.getByRole("listitem").filter({ hasText: "Cliente Zap" });
  await expect(zap).toHaveCount(0);
  const archived = inbox.getByRole("button", { name: /^Arquivadas/ });
  await expect(archived).toContainText("1");
  await archived.click();
  await expect(page).toHaveURL(/filtro=arquivadas/);
  await expect(inbox.getByRole("heading", { name: "Arquivadas" })).toBeVisible();

  // Its row's menu brings it back, and marks it unread.
  await zap.hover();
  await zap.getByRole("button", { name: "Ações da conversa com Cliente Zap" }).click();
  await page.getByRole("menuitem", { name: "Desarquivar" }).click();
  await expect(inbox.getByText("Nenhuma conversa arquivada")).toBeVisible();
  await inbox.getByRole("button", { name: "Voltar para as conversas" }).click();
  await expect(zap).toHaveCount(1);
  await expect(zap).not.toContainText("Não lida");
  // A right click on the row opens the same actions.
  await zap.getByRole("button").first().click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Abrir conversa" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Marcar como não lida" }).click();
  await expect(zap).toContainText("Não lida");
  // It stays unread: nothing open marks it read again.
  await page.waitForTimeout(1000);
  await expect(zap).toContainText("Não lida");
});
