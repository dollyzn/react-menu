import { test, expect, signIn } from "./fixtures";
import { API_URL } from "../playwright.config";

/**
 * The store assistant with the API's scripted model (ASSISTANT_FAKE_MODEL):
 * the sheet, a read tool's card, and a write that waits for approval.
 */
test("the assistant answers with cards and asks before changing the menu", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const menu = await (await page.request.get(`${API_URL}/api/v1/public/menu`)).json();
  const storeId = menu.data.store.id as string;
  await signIn(page);
  await page.goto(`/app/stores/${storeId}/reports`);

  await page.getByRole("button", { name: "Abrir o Pipo" }).click();
  const sheet = page.getByRole("dialog", { name: /Pipo/ });
  await expect(sheet.getByText("Como posso ajudar?")).toBeVisible();

  // The next questions come a moment after the answer: held here, to see the wait.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  let holding = true;
  await page.route("**/assistant/conversations/*/suggestions", async (route) => {
    if (holding) {
      holding = false;
      await held;
    }
    await route.continue();
  });

  // A read: the tool runs and its card shows above the answer.
  const field = sheet.getByLabel("Mensagem para o assistente");
  // Only an idle chat sends: after an approval is answered the chat sends the
  // answer by itself, and Enter typed while that runs is dropped.
  const ask = async (text: string) => {
    const send = sheet.getByRole("button", { name: "Enviar", exact: true });
    await expect(send).toBeVisible();
    await field.fill(text);
    // Ready to send: not reading a photo, not disabled.
    await expect(send).not.toHaveAttribute("aria-disabled", "true");
    await field.press("Enter");
  };
  await ask("Quanto vendi na última semana?");
  // The steps fold into one line (Chain of Thought) that opens into them.
  await sheet.getByRole("button", { name: /^Pensou (por|em)/ }).first().click();
  await expect(sheet.getByText("Consultou as vendas")).toBeVisible();
  await expect(sheet.getByRole("heading", { name: "Vendas" })).toBeVisible();
  await expect(sheet.getByText(/em \d+ pedidos/)).toBeVisible();
  // While the assistant writes the next questions, the strip says so.
  await expect(sheet.getByText("Pensando em sugestões…")).toBeVisible();
  release();
  // Next questions written for this answer, ready to tap.
  const followUps = sheet.getByRole("list", { name: "Sugestões para continuar" });
  await expect(followUps.getByText("E o horário de pico?")).toBeVisible();
  await expect(sheet.getByText("Pensando em sugestões…")).toBeHidden();
  // A mouse wheel scrolls the strip sideways when it doesn't fit.
  const overflowing = await followUps.evaluate((strip) => strip.scrollWidth > strip.clientWidth);
  if (overflowing) {
    await followUps.hover();
    await page.mouse.wheel(0, 240);
    await expect.poll(() => followUps.evaluate((strip) => strip.scrollLeft)).toBeGreaterThan(0);
  }

  // The choice groups, with who uses each.
  await ask("Quais grupos de escolha cada pastel usa?");
  await expect(sheet.getByRole("heading", { name: "Grupos de escolha" })).toBeVisible();
  await expect(sheet.getByText("Escolha o queijo").first()).toBeVisible();

  // A write: nothing changes until "Aprovar".
  await ask("Pausa o pastel de carne");
  const card = sheet.getByText(/^Alterar /);
  await expect(card).toBeVisible();
  const item = (await card.textContent())!.replace(/^Alterar /, "");
  await expect(sheet.getByText("Esperando sua aprovação")).toBeVisible();
  await sheet.getByRole("button", { name: "Aprovar" }).click();
  await expect(sheet.getByText("Pronto: 1 item(ns) alterado(s).")).toBeVisible();
  await expect(sheet.getByText("Aprovado por você.")).toBeVisible();

  const items = await page.request.get(`${API_URL}/api/v1/stores/${storeId}/items`, {
    params: { perPage: 100, name: item },
  });
  const rows = (await items.json()).data as { name: string; isAvailable: boolean }[];
  expect(rows.find((row) => row.name === item)?.isAvailable).toBe(false);

  // Back on sale (the other tests use the menu), declined first.
  await ask(`Volta a vender ${item}`);
  await sheet.getByRole("button", { name: "Recusar" }).click();
  await expect(sheet.getByText("Recusado: nada foi alterado.")).toBeVisible();
  // The card says so at once; the chat then sends the answer and the model replies.
  await expect(sheet.getByText("Tudo bem, não alterei nada.")).toBeVisible();
  await ask(`Volta a vender ${item}`);
  await sheet.getByRole("button", { name: "Aprovar" }).last().click();
  await expect(sheet.getByText("Pronto: 1 item(ns) alterado(s).")).toHaveCount(2);
  const after = await page.request.get(`${API_URL}/api/v1/stores/${storeId}/items`, {
    params: { perPage: 100, name: item },
  });
  expect(((await after.json()).data as { name: string; isAvailable: boolean }[]).find((row) => row.name === item)?.isAvailable).toBe(true);

  // Closing and opening the store, approved each time.
  await ask("Fecha a loja agora");
  await expect(sheet.getByText("Fechar a loja", { exact: true })).toBeVisible();
  await sheet.getByRole("button", { name: "Aprovar" }).click();
  await expect(sheet.getByText("Pronto: a loja está fechada.")).toBeVisible();
  await ask("Abre a loja de novo");
  await sheet.getByRole("button", { name: "Aprovar" }).click();
  await expect(sheet.getByText("Pronto: a loja está aberta.")).toBeVisible();

  // A photo shows its name and size, opens whole, and can be taken off.
  await page.getByLabel("Escolher fotos").setInputFiles("public/login-marquee/addons-light.webp");
  await sheet.getByRole("button", { name: "Ver addons-light.webp", exact: true }).click();
  const viewer = page.getByRole("dialog", { name: "addons-light.webp" });
  await expect(viewer.getByRole("img", { name: "addons-light.webp" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await sheet.getByRole("button", { name: "Remover addons-light.webp" }).click();

  // New items by category: the first one open, the others fold; declined.
  await ask("Cria os itens do cardápio da foto");
  await expect(sheet.getByText("Criar 6 itens no cardápio")).toBeVisible();
  await expect(sheet.getByText("X-Bacon")).toBeVisible();
  await expect(sheet.getByText("Frango bacon")).toBeHidden();
  await sheet.getByRole("button", { name: /Lanches com frango/ }).click();
  await expect(sheet.getByText("Frango bacon")).toBeVisible();
  await sheet.getByRole("button", { name: "Recusar" }).click();
  // The second declined card of this conversation (the first was the pause).
  await expect(sheet.getByText("Recusado: nada foi alterado.")).toHaveCount(2);
  await expect(sheet.getByText("Tudo bem, não alterei nada.")).toHaveCount(2);

  // The conversation is in the history.
  await sheet.getByRole("button", { name: "Nova conversa" }).click();
  await expect(sheet.getByText("Como posso ajudar?")).toBeVisible();
  await sheet.getByRole("button", { name: "Conversas anteriores" }).click();
  await page.getByRole("menuitem", { name: /Quanto vendi na última semana/ }).click();
  await expect(sheet.getByRole("heading", { name: "Vendas" })).toBeVisible();

  // The settings link closes the sheet and opens the store's tab.
  await sheet.getByRole("button", { name: "Conversas anteriores" }).click();
  await page.getByRole("menuitem", { name: "Configurar o assistente" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("tab", { name: "Assistente" })).toHaveAttribute("aria-selected", "true");
});

test("managers connect providers and choose the chat's models", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const menu = await (await page.request.get(`${API_URL}/api/v1/public/menu`)).json();
  await signIn(page);
  await page.goto(`/app/stores/${menu.data.store.id}?aba=assistente`);
  const tab = page.getByRole("tabpanel", { name: "Assistente" });

  // Connecting tests the key first (the e2e API takes "fake-" keys).
  await tab.getByRole("button", { name: "Conectar" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Conectar Claude (Anthropic)" });
  await dialog.getByRole("button", { name: "Testar e conectar" }).click();
  await expect(dialog.getByText("Cole a chave da API.")).toBeVisible();
  await dialog.getByLabel("Chave da API").fill("fake-e2e-key-123");
  await dialog.getByRole("button", { name: "Testar e conectar" }).click();
  await expect(page.getByText("Claude (Anthropic) conectado").first()).toBeVisible();
  await expect(tab.getByText("Assistente de teste")).toBeVisible();
  await expect(tab.getByText("Padrão", { exact: true })).toBeVisible();

  // Another model from the list, then made the default.
  await tab.getByRole("button", { name: "Adicionar modelo" }).click();
  // Space on the empty search adds nothing; hyphens and spaces may be left out.
  const models = page.getByPlaceholder("Buscar modelo…");
  await models.press("Space");
  await expect(models).toHaveValue(" ");
  await models.fill("haiku55");
  await page.getByRole("option", { name: /Claude Haiku 5.5/ }).click();
  await expect(page.getByText("Claude Haiku 5.5 adicionado").first()).toBeVisible();
  await tab.getByRole("button", { name: "Opções de Claude Haiku 5.5" }).click();
  await page.getByRole("menuitem", { name: "Usar como padrão" }).click();
  await expect(page.getByText("Claude Haiku 5.5 é o padrão").first()).toBeVisible();

  // Another provider: its models are there while the first one's are still asked. The ones that
  // arrive above don't take the highlight, so Enter adds the model chosen.
  await tab.getByRole("button", { name: "Conectar" }).first().click();
  const second = page.getByRole("dialog", { name: /^Conectar/ });
  await second.getByLabel("Chave da API").fill("fake-e2e-key-456");
  await second.getByRole("button", { name: "Testar e conectar" }).click();
  await expect(second).toBeHidden();
  let answer: () => void = () => undefined;
  let held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/assistant-settings/models", async (route) => {
    if (route.request().postDataJSON()?.provider !== "anthropic") return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    body.data.push({ ...body.data[0], id: "claude-late-1", name: "G que chegou depois" });
    await held;
    await route.fulfill({ response, json: body });
  });
  const late = page.getByRole("option", { name: /G que chegou depois/ });
  // A fresh page: the first provider's list was already read above.
  await page.reload();
  await tab.getByRole("button", { name: "Adicionar modelo" }).click();
  await expect(page.getByText("Perguntando ao provedor…").first()).toBeVisible();
  // Nothing matches yet: it still says a provider is being asked.
  await models.fill("zzz");
  await expect(page.getByRole("option")).toHaveCount(0);
  await expect(page.getByText("Perguntando ao provedor…")).toBeVisible();
  await models.fill("");
  const chosen = page.getByRole("option", { name: /GPT-6.2 Sol/ });
  for (let step = 0; step < 8 && (await chosen.getAttribute("data-highlighted")) === null; step++) {
    await page.keyboard.press("ArrowDown");
  }
  await expect(chosen).toHaveAttribute("data-highlighted", "");
  answer();
  await expect(late).toBeVisible();
  await expect(chosen).toHaveAttribute("data-highlighted", "");
  await page.keyboard.press("Enter");
  await expect(page.getByText("GPT-6.2 Sol adicionado").first()).toBeVisible();

  // The same for the first match of a search, highlighted by itself.
  held = new Promise<void>((resolve) => (answer = resolve));
  await page.reload();
  await tab.getByRole("button", { name: "Adicionar modelo" }).click();
  await models.fill("g");
  const best = page.getByRole("option", { name: /GPT-6.1 Terra/ });
  await expect(best).toHaveAttribute("data-highlighted", "");
  answer();
  await expect(late).toBeVisible();
  await expect(best).toHaveAttribute("data-highlighted", "");
  await page.keyboard.press("Enter");
  await expect(page.getByText("GPT-6.1 Terra adicionado").first()).toBeVisible();
  await page.unroute("**/assistant-settings/models");
  await tab.getByRole("button", { name: /^Opções de .*OpenAI/ }).click();
  await page.getByRole("menuitem", { name: "Desconectar" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Desconectar" }).click();
  await expect(page.getByText(/OpenAI.* desconectado/).first()).toBeVisible();

  // Disconnecting removes the key and its models.
  await tab.getByRole("button", { name: "Opções de Claude (Anthropic)" }).click();
  await page.getByRole("menuitem", { name: "Desconectar" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Desconectar" }).click();
  await expect(page.getByText("Claude (Anthropic) desconectado").first()).toBeVisible();
  await expect(tab.getByText("Conecte um provedor para escolher os modelos.")).toBeVisible();
});

test("on the WhatsApp tab the assistant reads the connection and turns a notice off after approval", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const menu = await (await page.request.get(`${API_URL}/api/v1/public/menu`)).json();
  const storeId = menu.data.store.id as string;
  await signIn(page);
  await page.goto(`/app/stores/${storeId}?aba=whatsapp`);
  await page.getByRole("button", { name: "Conectar número de teste" }).click();
  await expect(page.getByText("+55 11 90000-0000")).toBeVisible();
  try {
    const retirado = page.getByRole("switch", { name: 'Enviar "Retirado"' });
    await expect(retirado).toBeChecked();

    await page.getByRole("button", { name: "Abrir o Pipo" }).click();
    const sheet = page.getByRole("dialog", { name: /Pipo/ });
    // The tab's own questions come first: three of its four, so at least two
    // of the three only this tab has (the fourth every manager screen may show).
    await expect(
      sheet.getByRole("button", {
        name: /^(Alguma mensagem falhou hoje\?|Quais avisos os clientes recebem\?|Desliga o aviso de pedido entregue)$/,
      })
    ).not.toHaveCount(0);

    const field = sheet.getByLabel("Mensagem para o assistente");
    await field.fill("Como está o WhatsApp?");
    await field.press("Enter");
    await expect(sheet.getByRole("heading", { name: "WhatsApp +55 11 90000-0000" })).toBeVisible();
    await expect(sheet.getByText("Avisos de pedido ligados")).toBeVisible();

    // A write: the card says what changes; the tab follows once approved.
    await field.fill("Desliga o aviso de entregue");
    await field.press("Enter");
    await expect(sheet.getByText("Desligar no WhatsApp: Retirado")).toBeVisible();
    await sheet.getByRole("button", { name: "Aprovar" }).click();
    await expect(sheet.getByText("Pronto: o WhatsApp foi atualizado.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(retirado).not.toBeChecked();
  } finally {
    // The other tests run without WhatsApp, even when this one fails.
    await page.goto(`/app/stores/${storeId}?aba=whatsapp`);
    await page.getByRole("button", { name: "Desconectar" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Desconectar" }).click();
    await expect(page.getByRole("button", { name: "Conectar número de teste" })).toBeVisible();
  }
});

test("on the Funcionamento tab the assistant changes a day's hours after approval", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const menu = await (await page.request.get(`${API_URL}/api/v1/public/menu`)).json();
  const storeId = menu.data.store.id as string;
  await signIn(page);
  const hours = `${API_URL}/api/v1/stores/${storeId}/hours`;
  const store = (await (await page.request.get(`${API_URL}/api/v1/stores/${storeId}`)).json()).data;
  const saved = { scheduleEnabled: store.scheduleEnabled, openingHours: store.openingHours ?? [] };
  // On a schedule (the tab lists the days), Sunday closed: what the
  // scripted model's "Abre também no domingo" changes.
  await page.request.put(hours, {
    data: { scheduleEnabled: true, openingHours: [{ day: 1, opens: "18:00", closes: "23:00" }] },
  });
  try {
    await page.goto(`/app/stores/${storeId}?aba=funcionamento`);
    // An edit not saved yet: the tab must not save it over Pipo's change.
    await page.getByRole("checkbox", { name: "Abre terça" }).click();
    await page.getByRole("button", { name: "Perguntar ao Pipo sobre o horário de funcionamento" }).click();
    await page.getByRole("menuitem", { name: "Abre também no domingo, das 18h às 23h" }).click();
    const sheet = page.getByRole("dialog", { name: /Pipo/ });
    // The card names the day and what it becomes.
    await expect(sheet.getByText("Horário de domingo: 18:00 – 23:00")).toBeVisible();
    await expect(sheet.getByText("Fechado", { exact: true })).toBeVisible();
    await sheet.getByRole("button", { name: "Aprovar" }).click();
    await expect(sheet.getByText(/Pronto: o horário/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByText("O horário foi mudado em outro lugar")).toBeVisible();
    await expect(page.getByRole("button", { name: "Salvar horário" })).toBeDisabled();
    await page.getByRole("button", { name: "Ver o horário salvo" }).click();
    // The tab follows: Sunday opens, the edit is gone.
    await expect(page.getByRole("checkbox", { name: "Abre domingo" })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Abre terça" })).not.toBeChecked();
  } finally {
    // The other tests use the demo store as it was, open included.
    await page.request.put(hours, { data: saved });
    await page.request.patch(`${API_URL}/api/v1/stores/${storeId}/status`, { data: { status: store.status } });
  }
});

test("Perguntar ao Pipo on a chart asks in a new conversation, and an answer that arrives closed pops up", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const menu = await (await page.request.get(`${API_URL}/api/v1/public/menu`)).json();
  const storeId = menu.data.store.id as string;
  await signIn(page);
  await page.goto(`/app/stores/${storeId}/overview`);

  // The answer takes a moment, so the sheet can be closed before it comes.
  await page.route("**/assistant/chat", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await page.getByRole("button", { name: "Perguntar ao Pipo sobre o ritmo de vendas" }).click();
  await page.getByRole("menuitem", { name: "O que está vendendo mais hoje?" }).click();
  const sheet = page.getByRole("dialog", { name: /Pipo/ });
  await expect(sheet.getByText("O que está vendendo mais hoje?")).toBeVisible();

  await sheet.getByRole("button", { name: "Fechar o assistente" }).click();
  await expect(sheet).toBeHidden();
  const button = page.getByRole("button", { name: /^Abrir o Pipo/ });
  await expect(button).toHaveAccessibleName(/\(resposta nova\)/);
  const bubble = page.getByRole("region", { name: "Aviso do Pipo: Pipo respondeu" });
  await expect(bubble).toBeVisible();
  await bubble.getByRole("button", { name: "Ver resposta" }).click();
  await expect(sheet).toBeVisible();
  await expect(bubble).toBeHidden();
  await sheet.getByRole("button", { name: "Fechar o assistente" }).click();
  await expect(button).toHaveAccessibleName("Abrir o Pipo, o assistente");
});

test("Perguntar ao Pipo in an item's actions asks about that item", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const menu = await (await page.request.get(`${API_URL}/api/v1/public/menu`)).json();
  const storeId = menu.data.store.id as string;
  await signIn(page);
  await page.goto(`/app/stores/${storeId}/items`);

  const firstRow = page.getByRole("row").nth(1);
  const name = (await firstRow.getByRole("cell").nth(1).textContent())!.trim();
  await firstRow.getByRole("button", { name: "Abrir menu" }).click();
  await page.getByRole("menuitem", { name: "Perguntar ao Pipo" }).click();
  await page.getByRole("menuitem", { name: `Em que dias e horários ${name} vende mais?` }).click();
  const sheet = page.getByRole("dialog", { name: /Pipo/ });
  await expect(sheet.getByText(`Em que dias e horários ${name} vende mais?`)).toBeVisible();
});

test("an answer is copied as an image with its question", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 1280, height: 900 });
  const menu = await (await page.request.get(`${API_URL}/api/v1/public/menu`)).json();
  const storeId = menu.data.store.id as string;
  await signIn(page);
  await page.goto(`/app/stores/${storeId}/overview`);
  await page.getByRole("button", { name: "Abrir o Pipo" }).click();
  const sheet = page.getByRole("dialog", { name: /Pipo/ });
  const field = sheet.getByLabel("Mensagem para o assistente");
  await field.fill("Quanto vendi na última semana?");
  await field.press("Enter");

  await sheet.getByRole("button", { name: "Copiar como imagem" }).click();
  await expect(page.getByText("Imagem copiada. É só colar na conversa.")).toBeVisible();
  const image = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const blob = await item.getType("image/png");
    const bitmap = await createImageBitmap(blob);
    return { type: blob.type, width: bitmap.width, height: bitmap.height };
  });
  // The answer at its width in the sheet, framed, at 2x.
  expect(image.type).toBe("image/png");
  expect(image.width).toBeGreaterThan(900);
  expect(image.height).toBeGreaterThan(400);
});

test("an answer is rated, the store sees the totals and the platform reviews it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const menu = await (await page.request.get(`${API_URL}/api/v1/public/menu`)).json();
  const storeId = menu.data.store.id as string;
  await signIn(page);
  await page.goto(`/app/stores/${storeId}/overview`);
  await page.getByRole("button", { name: "Abrir o Pipo" }).click();
  const sheet = page.getByRole("dialog", { name: /Pipo/ });
  const field = sheet.getByLabel("Mensagem para o assistente");
  const question = `Quanto vendi na última semana? (${Date.now()})`;
  await field.fill(question);
  await field.press("Enter");

  // 👍 is one tap (and a second takes it back).
  const up = sheet.getByRole("button", { name: "Boa resposta" });
  await up.click();
  await expect(up).toHaveAttribute("aria-pressed", "true");
  await expect(sheet.getByRole("status").filter({ hasText: "Valeu pelo retorno!" })).toBeVisible();
  await up.click();
  await expect(up).toHaveAttribute("aria-pressed", "false");

  // 👎 asks why, and says how long the answer is kept.
  const down = sheet.getByRole("button", { name: "Resposta ruim" });
  await down.click();
  const why = page.getByRole("dialog", { name: "O que não foi bom?" });
  await expect(why.getByText(/ficam guardadas por 180 dias/)).toBeVisible();
  await why.getByRole("button", { name: "Número errado" }).click();
  await why.getByLabel("Comentário").fill("O total da semana veio diferente do relatório.");
  await why.getByRole("button", { name: "Enviar" }).click();
  await expect(why).toBeHidden();
  await expect(down).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");

  // The store's managers see totals only.
  await page.goto(`/app/stores/${storeId}?aba=assistente`);
  const insights = page.getByRole("tabpanel", { name: "Assistente" });
  await expect(insights.getByText("Pipo na loja")).toBeVisible();
  await expect(insights.getByText("Respostas úteis")).toBeVisible();
  await expect(insights.getByRole("list", { name: "Quem mais usa o Pipo" })).toBeVisible();
  await expect(insights.getByText("O total da semana veio diferente")).toHaveCount(0);

  // The platform reviews it with the answer, from the account menu.
  await page.getByRole("button", { name: "Menu do usuário" }).click();
  await page.getByRole("menuitem", { name: "Qualidade do Pipo" }).click();
  // The dev server compiles the page on its first visit.
  await page.waitForURL("**/app/admin/pipo", { timeout: 60_000 });
  await expect(page.getByRole("heading", { name: "Qualidade do Pipo" })).toBeVisible();
  await expect(page.getByText("Respostas úteis")).toBeVisible();
  // Enough models for the filter to have a search: the list's answer gains some.
  await page.route("**/admin/assistant/feedback?**", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const facets = body.data?.meta?.facets ?? body.meta?.facets;
    if (facets) for (const id of [...Array(12).keys()]) facets.model[id < 2 ? `google:gemini-${id}` : `openai:gpt-${id}`] = 1;
    await route.fulfill({ response, json: body });
  });
  await page.getByRole("tab", { name: "Avaliações" }).click();
  const reviews = page.getByRole("tabpanel", { name: "Avaliações" });
  await reviews.getByRole("button", { name: "Filtrar por modelo" }).click();
  await page.getByPlaceholder("Buscar modelo…").fill("google");
  await expect(page.getByRole("option")).toHaveText([/gemini-0/, /gemini-1/]);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await reviews.getByText(question).first().click();
  const detail = page.getByRole("dialog", { name: "Não ajudou" });
  await expect(detail.getByText("O total da semana veio diferente do relatório.")).toBeVisible();
  await expect(detail.getByText("Número errado")).toBeVisible();
  await expect(detail.getByText(question)).toBeVisible();
  await detail.getByRole("button", { name: "Resolvida" }).click();
  await detail.getByLabel("Anotação").fill("Conferido: o relatório conta só pedidos pagos.");
  await detail.getByRole("button", { name: "Salvar revisão" }).click();
  await expect(page.getByText("Revisão salva").first()).toBeVisible();
});

test.describe("Pipo's news", () => {
  test.use({ pipoNews: true });

  test("a milestone is celebrated once, then the morning brief comes until it is silenced", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const menu = await (await page.request.get(`${API_URL}/api/v1/public/menu`)).json();
    const storeId = menu.data.store.id as string;
    await signIn(page);
    // The day's pulse says 100 orders.
    await page.route("**/dashboard/today", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.data.sales.orders = 104;
      await route.fulfill({ response, json: body });
    });
    await page.goto(`/app/stores/${storeId}/items`);

    const party = page.getByRole("region", { name: "Aviso do Pipo: 100 pedidos hoje!" });
    await expect(party).toBeVisible();
    await party.getByRole("button", { name: "Fechar o aviso" }).click();
    const brief = page.getByRole("region", { name: /^Aviso do Pipo: (Bom dia|Boa tarde|Boa noite).*O resumo de hoje:$/ });
    await expect(brief).toBeVisible();
    await expect(brief.getByRole("listitem").first()).toBeVisible();

    // Told today: not again after a reload, but the brief stays until it is answered.
    await page.reload();
    await expect(brief).toBeVisible();
    await expect(party).toBeHidden();
    await brief.getByRole("button", { name: "Não mostrar mais" }).click();
    await expect(brief).toBeHidden();
    await page.reload();
    await expect(page.getByRole("button", { name: /^Abrir o Pipo/ })).toBeVisible();
    await expect(page.getByRole("region", { name: /^Aviso do Pipo/ })).toHaveCount(0);
  });

  test("on a phone's POS the notice sits over the page's sticky search, not under it", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const menu = await (await page.request.get(`${API_URL}/api/v1/public/menu`)).json();
    await signIn(page);
    await page.goto(`/app/stores/${menu.data.store.id}/pos`);
    const brief = page.getByRole("region", { name: /^Aviso do Pipo/ }).first();
    await expect(brief).toBeVisible();
    await expect(page.getByRole("searchbox", { name: "Buscar produto" })).toBeVisible();
    // A trial click checks that nothing covers the button (the POS's sticky
    // search, z-10 like the header, was drawn over it).
    await brief.getByRole("button", { name: "Não mostrar mais" }).click({ trial: true, timeout: 3000 });
  });
});

test("a long conversation offers a new one, and one left for hours opens as new", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const menu = await (await page.request.get(`${API_URL}/api/v1/public/menu`)).json();
  const storeId = menu.data.store.id as string;
  await signIn(page);
  await page.goto(`/app/stores/${storeId}/reports`);
  await page.getByRole("button", { name: "Abrir o Pipo" }).click();
  const sheet = page.getByRole("dialog", { name: /Pipo/ });
  await expect(sheet.getByText("Como posso ajudar?")).toBeVisible();
  const field = sheet.getByLabel("Mensagem para o assistente");
  const send = sheet.getByRole("button", { name: "Enviar", exact: true });
  const ask = async (text: string) => {
    await expect(send).toBeVisible();
    await field.fill(text);
    await expect(send).not.toHaveAttribute("aria-disabled", "true");
    await field.press("Enter");
    // Answered: the field can send again.
    await expect(send).toBeVisible();
  };
  const shots = process.env.PIPO_SHOTS;

  // Ten questions: the notice offers a new conversation.
  const notice = sheet.getByText("Conversa longa");
  const questions = ["Quanto vendi na última semana?", "Quais itens do cardápio estão pausados?", "Tem pedido atrasado?"];
  for (let n = 0; n < 9; n++) await ask(questions[n % questions.length]);
  await expect(notice).toBeHidden();
  await ask("Quanto vendi na última semana?");
  await expect(notice).toBeVisible();
  if (shots) await sheet.screenshot({ path: `${shots}/pipo-conversa-longa.png` });
  // Closed, it stays closed in this conversation.
  await sheet.getByRole("button", { name: "Fechar o aviso" }).click();
  await expect(notice).toBeHidden();
  await ask("Tem pedido atrasado?");
  await expect(notice).toBeHidden();

  // "Nova conversa" from the notice: a fresh chat, the long one in the history.
  await page.reload();
  await page.getByRole("button", { name: "Abrir o Pipo" }).click();
  await expect(notice).toBeVisible();
  await sheet.getByRole("button", { name: "Nova conversa" }).last().click();
  await expect(sheet.getByText("Como posso ajudar?")).toBeVisible();

  // One answer, then left for 4 hours: the next visit opens a new one.
  await ask("Tem pedido atrasado?");
  const key = await page.evaluate((store) => Object.keys(localStorage).find((k) => k.startsWith("assistant:") && k.endsWith(store)), storeId);
  expect(key).toBeTruthy();
  const prefs = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), key!)) ?? "{}");
  expect(prefs.conversationId).toBeTruthy();
  await page.evaluate(
    ([k, value]) => localStorage.setItem(k, value),
    [key!, JSON.stringify({ ...prefs, conversationAt: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString() })]
  );
  await page.reload();
  await page.getByRole("button", { name: "Abrir o Pipo" }).click();
  await expect(sheet.getByText("Como posso ajudar?")).toBeVisible();
  if (shots) await sheet.screenshot({ path: `${shots}/pipo-nova-conversa.png` });
  // Still in the history.
  await sheet.getByRole("button", { name: "Conversas anteriores" }).click();
  await expect(page.getByRole("menuitem", { name: /Tem pedido atrasado/ }).first()).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/pipo-historico.png` });
});
