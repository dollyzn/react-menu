import type { APIRequestContext } from "@playwright/test";
import { test, expect, signIn, createStoreViaApi } from "./fixtures";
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
    .poll(async () => (await sentTo(page.request)).some((body) => body.includes("Chamei alguém da equipe")))
    .toBe(true);

  // Conversas lists it waiting for someone; giving it back resumes the bot.
  await attendant.getByRole("link", { name: "Ver conversas" }).click();
  await expect(page).toHaveURL(/\/conversations$/);
  await page.getByRole("button", { name: "Esperando alguém", exact: true }).click();
  const row = page.getByRole("button", { name: /Cliente Zap/ });
  await expect(row).toContainText("Esperando alguém");
  await row.click();
  const conversation = page.getByRole("region", { name: "Conversa", exact: true });
  await expect(conversation.getByRole("heading", { name: "Cliente Zap" })).toBeVisible();
  await expect(conversation.getByText("quero falar com um atendente")).toBeVisible();
  await expect(conversation.getByRole("link", { name: "Responder no WhatsApp" })).toHaveAttribute(
    "href",
    `https://wa.me/${waId}`
  );
  await conversation.getByRole("button", { name: "Devolver ao atendimento automático" }).click();
  await expect(conversation.getByRole("button", { name: "Assumir a conversa" })).toBeVisible();
  await expect(conversation.getByText("Atendimento automático", { exact: true })).toBeVisible();
});
