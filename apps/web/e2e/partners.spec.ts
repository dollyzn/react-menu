import { request as playwrightRequest } from "@playwright/test";
import { test, expect, signIn, apiSignIn, DEMO_STAFF } from "./fixtures";
import { API_URL } from "../playwright.config";

/** The development fake (PAYMENTS_FAKE_GATEWAY): one pretend machine. */
const FAKE_TERMINAL = "FAKE_POINT__TESTE";

/**
 * A partner (ADR 0024) sells on the machine the store lent them; the store
 * makes it and hands it over; the partner hands it to the customer and sees
 * the commission to receive.
 */
test("partner: sells on the lent machine, the store hands it over, the partner delivers", async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const menu = (await (await request.get(`${API_URL}/api/v1/public/menu`)).json()).data;
  const storeId = menu.store.id as string;
  const store = (path: string) => `${API_URL}/api/v1/stores/${storeId}${path}`;

  // The store: the machine on and lent to the demo partner.
  await apiSignIn(request);
  const partners = (await (await request.get(store("/partners"))).json()).data as { id: string; name: string }[];
  const partner = partners.find((candidate) => candidate.name === "Açaí da Praça")!;
  expect((await request.post(store("/point/terminals"), { data: { terminalId: FAKE_TERMINAL, name: "Açaí" } })).ok()).toBeTruthy();
  expect(
    (await request.put(store(`/point/terminals/${FAKE_TERMINAL}/partner`), { data: { partnerId: partner.id } })).ok()
  ).toBeTruthy();

  try {
    // The partner lands on their own POS, with their commission on screen.
    await signIn(page, DEMO_STAFF.partner, { landing: /\/partner$/ });
    await expect(page.getByText("Comissão: 10% de cada venda")).toBeVisible();

    await page.getByRole("searchbox", { name: "Buscar produto" }).fill("coca");
    await page.getByRole("button", { name: /^Coca-Cola/ }).first().click();
    await page.getByLabel("Nome do cliente").fill("Cliente da Praça");
    await expect(page.getByText("Sua comissão nesta venda")).toBeVisible();

    await page.getByRole("button", { name: "Vender e cobrar na maquininha" }).click();
    const charging = page.getByRole("dialog", { name: /Cobrar/ });
    await charging.getByRole("button", { name: /^Cobrar R\$/ }).click();
    await expect(charging).toHaveAccessibleName(/Cobrar pedido #\d+/);
    const number = (await charging.getByRole("heading").first().textContent())!.match(/#(\d+)/)![1];
    await charging.getByRole("button", { name: "Simular aprovação" }).click();
    await expect(charging.getByText("Pagamento aprovado")).toBeVisible();
    await charging.getByRole("button", { name: "Concluir" }).click();

    // A drink skips the kitchen: ready at the store at once. Its first visit
    // compiles the route on the dev server (slow on CI) before the list loads.
    await page.getByRole("link", { name: "Meus pedidos" }).click();
    await expect(page).toHaveURL(/\/partner\/orders$/, { timeout: 30_000 });
    const name = `Pedido ${number} de Cliente da Praça`;
    const ready = page.getByRole("region", { name: "Pronto na loja" });
    const withYou = page.getByRole("region", { name: "Com você" });
    await expect(ready.getByRole("article", { name })).toBeVisible({ timeout: 15_000 });

    // The store's board knows whose it is; the counter hands it over.
    const board = (await (await request.get(store("/orders"))).json()).data as { id: string; number: number; partner: { name: string } | null }[];
    const order = board.find((candidate) => String(candidate.number) === number && candidate.partner)!;
    expect(order.partner?.name).toBe("Açaí da Praça");
    expect((await request.post(store(`/orders/${order.id}/complete`))).ok()).toBeTruthy();

    // With the partner now (live): they hand it to the customer. The card
    // moves columns: the old one stays (inert) while it animates out.
    const card = withYou.getByRole("article", { name });
    await expect(card.getByRole("button", { name: "Entreguei ao cliente" })).toBeVisible();
    await expect(ready.getByRole("article", { name })).toHaveCount(0);
    await card.getByRole("button", { name: "Entreguei ao cliente" }).click();
    // Over: it leaves the columns for today's finished list.
    await expect(page.getByRole("article", { name })).toHaveCount(0);
    await expect(page.getByText("Entregues e cancelados hoje")).toBeVisible();

    await page.getByRole("link", { name: "Comissão" }).click();
    await expect(page.getByRole("heading", { name: "Comissão" })).toBeVisible();
    await expect(page.getByText("A receber")).toBeVisible();
  } finally {
    // The other POS tests expect no machine.
    await request.delete(store(`/point/terminals/${FAKE_TERMINAL}`));
  }
});

test("partner: the store's screens are closed to them", async ({ page }) => {
  const menu = (await (await page.request.get(`${API_URL}/api/v1/public/menu`)).json()).data;
  const storeId = menu.store.id as string;
  await signIn(page, DEMO_STAFF.partner, { landing: /\/partner$/ });

  // The sidebar has only their area.
  await expect(page.getByRole("link", { name: "Meus pedidos" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Pedidos", exact: true })).toBeHidden();

  // The API refuses the store's own data.
  const orders = await page.request.get(`${API_URL}/api/v1/stores/${storeId}/orders`);
  expect(orders.status()).toBe(403);
});

/**
 * Managers: the partners table (search in the URL), the partner's page
 * (breadcrumb, tabs), what it may sell, and a sale's commission marked
 * paid from the sales table, then undone.
 */
test("partners: managers follow the table, settle a sale and choose the menu", async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const menu = (await (await request.get(`${API_URL}/api/v1/public/menu`)).json()).data;
  const storeId = menu.store.id as string;
  const store = (path: string) => `${API_URL}/api/v1/stores/${storeId}${path}`;
  await apiSignIn(request);
  const partners = (await (await request.get(store("/partners"))).json()).data as { id: string; name: string }[];
  const partner = partners.find((candidate) => candidate.name === "Açaí da Praça")!;
  expect((await request.post(store("/point/terminals"), { data: { terminalId: FAKE_TERMINAL, name: "Açaí" } })).ok()).toBeTruthy();
  expect(
    (await request.put(store(`/point/terminals/${FAKE_TERMINAL}/partner`), { data: { partnerId: partner.id } })).ok()
  ).toBeTruthy();

  // A sale handed over to the partner: commission to pay.
  const seller = await playwrightRequest.newContext();
  let number = "";
  try {
    await apiSignIn(seller, DEMO_STAFF.partner);
    const coca = menu.categories.flatMap((category: { items: { id: string; name: string }[] }) => category.items).find(
      (item: { name: string }) => item.name.startsWith("Coca-Cola")
    );
    const sold = (
      await (
        await seller.post(store("/partner/orders"), {
          data: { customer: { name: "Acerto" }, lines: [{ itemId: coca.id, quantity: 2 }] },
        })
      ).json()
    ).data as { id: string; number: number };
    number = String(sold.number);
    const charge = (
      await (await seller.post(store(`/partner/orders/${sold.id}/point-charges`), { data: { paymentType: "debit_card" } })).json()
    ).data as { id: string };
    expect(
      (await seller.post(store(`/partner/orders/${sold.id}/point-charges/${charge.id}/simulate`), { data: { approve: true } })).ok()
    ).toBeTruthy();
    expect((await request.post(store(`/orders/${sold.id}/complete`))).ok()).toBeTruthy();

    await signIn(page);
    await page.goto(`/app/stores/${storeId}/partners`);
    const row = page.getByRole("row", { name: /Açaí da Praça/ });
    await expect(row).toBeVisible();
    await page.getByRole("searchbox").first().fill("ninguém");
    await expect(row).toBeHidden();
    await expect(page).toHaveURL(/ninguém|ningu%C3%A9m/);
    await page.getByRole("searchbox").first().fill("");
    await row.click();

    // The partner's page: breadcrumb with its name, the tabs. Its first visit
    // compiles the route on the dev server (slow on CI) before the name loads.
    await expect(page).toHaveURL(/\/partners\/[0-9a-f-]{36}/, { timeout: 30_000 });
    await expect(page.getByRole("navigation", { name: "breadcrumb" }).getByText("Açaí da Praça")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole("tab", { name: "Visão geral" })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("[data-slot=card-title]", { hasText: "Vendas por dia" })).toBeVisible();

    // Sales: pick the sale, mark it paid, then undo the settlement.
    await page.getByRole("tab", { name: "Vendas e acertos" }).click();
    await page.getByRole("checkbox", { name: `Escolher o pedido ${number}` }).click();
    await page.getByRole("button", { name: "Marcar como paga" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Marcar como pago" }).click();
    await expect(page.getByText(/marcada como paga/).first()).toBeVisible();
    await page.getByRole("button", { name: "Desfazer" }).first().click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Desfazer acerto" }).click();
    await expect(page.getByText("Acerto desfeito")).toBeVisible();

    // What it may sell: only one category.
    const first = menu.categories[0] as { id: number; name: string };
    await page.getByRole("tab", { name: "Configurações" }).click();
    await page.getByText("Só algumas categorias").click();
    await page.getByRole("switch", { name: `Liberar ${first.name}` }).click();
    await page.getByRole("button", { name: "Salvar cardápio" }).click();
    await expect(page.getByText("Cardápio do parceiro salvo")).toBeVisible();
    const saved = (await (await request.get(store(`/partners/${partner.id}`))).json()).data;
    expect(saved.catalogMode).toBe("selected");
    expect(saved.categoryIds).toEqual([first.id]);
  } finally {
    await request.put(store(`/partners/${partner.id}/catalog`), { data: { mode: "all", categoryIds: [], excludedItemIds: [] } });
    await request.delete(store(`/point/terminals/${FAKE_TERMINAL}`));
    await seller.dispose();
  }
});

test("partner's attendant: sells without seeing the commission", async ({ page }) => {
  const menu = (await (await page.request.get(`${API_URL}/api/v1/public/menu`)).json()).data;
  const storeId = menu.store.id as string;
  await signIn(page, DEMO_STAFF.partnerAttendant, { landing: /\/partner$/ });

  await expect(page.getByRole("link", { name: "Meus pedidos" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Comissão" })).toBeHidden();
  await page.getByRole("searchbox", { name: "Buscar produto" }).fill("coca");
  await page.getByRole("button", { name: /^Coca-Cola/ }).first().click();
  await expect(page.getByText(/Sua comissão/)).toBeHidden();
  await expect(page.getByText(/de cada venda/)).toBeHidden();

  // The commission page says it is the partner's managers'.
  await page.goto(`/app/stores/${storeId}/partner/commission`);
  await expect(page.getByText("Só para quem gerencia o parceiro")).toBeVisible();
});

/**
 * A partner asks to cancel: the order's detail (what the notification opens)
 * shows the request at the top, also when it was already open.
 */
test("partners: the order's detail shows a cancellation asked, live", async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const menu = (await (await request.get(`${API_URL}/api/v1/public/menu`)).json()).data;
  const storeId = menu.store.id as string;
  const store = (path: string) => `${API_URL}/api/v1/stores/${storeId}${path}`;
  await apiSignIn(request);
  const partners = (await (await request.get(store("/partners"))).json()).data as { id: string; name: string }[];
  const partner = partners.find((candidate) => candidate.name === "Açaí da Praça")!;
  await request.post(store("/point/terminals"), { data: { terminalId: FAKE_TERMINAL, name: "Açaí" } });
  await request.put(store(`/point/terminals/${FAKE_TERMINAL}/partner`), { data: { partnerId: partner.id } });

  const seller = await playwrightRequest.newContext();
  try {
    await apiSignIn(seller, DEMO_STAFF.partner);
    type MenuItem = { id: string; name: string; isAvailable: boolean; stockLeft: number | null; optionGroups: { minChoices: number }[] };
    const items = menu.categories.flatMap((category: { items: MenuItem[] }) => category.items) as MenuItem[];
    // A pastry still on sale: earlier specs may have used up the stock of the first ones.
    const pastry = items.find(
      (item) =>
        /^Pastel/.test(item.name) &&
        item.isAvailable &&
        (item.stockLeft ?? 1) > 0 &&
        item.optionGroups.every((group) => group.minChoices === 0)
    )!;
    const placed = await seller.post(store("/partner/orders"), {
      data: { customer: { name: "Desistente" }, lines: [{ itemId: pastry.id, quantity: 1 }] },
    });
    expect(placed.ok(), await placed.text()).toBeTruthy();
    const sold = (await placed.json()).data as { id: string; number: number };
    const charged = await seller.post(store(`/partner/orders/${sold.id}/point-charges`), { data: { paymentType: "debit_card" } });
    expect(charged.ok(), await charged.text()).toBeTruthy();
    const charge = (await charged.json()).data as { id: string };
    expect(
      (await seller.post(store(`/partner/orders/${sold.id}/point-charges/${charge.id}/simulate`), { data: { approve: true } })).ok()
    ).toBeTruthy();
    // Made at the store: past the partner's window (until the kitchen starts).
    const detail = (await (await request.get(store(`/orders/${sold.id}`))).json()).data;
    await request.post(store("/kitchen/prepare"), {
      data: { units: detail.items.map((line: { id: number; quantity: number }) => ({ lineId: line.id, quantity: line.quantity })) },
    });

    // The manager has the order open when the partner asks.
    await signIn(page);
    await page.goto(`/app/stores/${storeId}/orders?pedido=${sold.id}`);
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByText("Desistente").first()).toBeVisible();
    const asked = await seller.post(store(`/partner/orders/${sold.id}/cancel-request`), { data: { reason: "A cliente foi embora" } });
    expect(asked.ok()).toBeTruthy();
    await expect(sheet.getByText("Cancelamento solicitado")).toBeVisible();
    await expect(sheet.getByText(/A cliente foi embora/)).toBeVisible();

    // Opened from the notification's link: there too.
    await page.goto(`/app/stores/${storeId}/orders?pedido=${sold.id}`);
    await expect(page.getByRole("dialog").getByText("Cancelamento solicitado")).toBeVisible();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Aprovar" })).toBeVisible();
  } finally {
    await request.delete(store(`/point/terminals/${FAKE_TERMINAL}`));
    await seller.dispose();
  }
});

/** A partner made to try things out (never sold) is deleted from its page, which goes back to the list. */
test("partners: a manager deletes a partner that never sold", async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const menu = (await (await request.get(`${API_URL}/api/v1/public/menu`)).json()).data;
  const storeId = menu.store.id as string;
  await apiSignIn(request);
  const name = `Teste ${Date.now().toString(36)}`;
  const made = await request.post(`${API_URL}/api/v1/stores/${storeId}/partners`, {
    data: { name, commissionType: "percent", commissionValue: 5, cancelPolicy: "until_kitchen" },
  });
  expect(made.ok()).toBeTruthy();
  const partnerId = (await made.json()).data.id as string;

  await signIn(page);
  // From the list, "Cancelar" only closes the dialog: the row behind it doesn't open.
  await page.goto(`/app/stores/${storeId}/partners`);
  await page.getByRole("row", { name: new RegExp(name) }).getByRole("button", { name: `Ações de ${name}` }).click();
  await page.getByRole("menuitem", { name: "Excluir parceiro" }).click();
  // The row would open by a client-side push, after the click returns: give it the time to.
  const opened = page.waitForURL(new RegExp(`/partners/${partnerId}$`), { timeout: 2_000 }).then(
    () => true,
    () => false
  );
  await page.getByRole("alertdialog", { name: `Excluir ${name}?` }).getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect(await opened).toBe(false);

  await page.goto(`/app/stores/${storeId}/partners/${partnerId}`);
  await page.getByRole("button", { name: `Ações de ${name}` }).click();
  await page.getByRole("menuitem", { name: "Excluir parceiro" }).click();
  const confirm = page.getByRole("alertdialog", { name: `Excluir ${name}?` });
  await expect(confirm).toContainText("Não dá para desfazer.");
  await confirm.getByRole("button", { name: "Excluir parceiro" }).click();

  await expect(page).toHaveURL(new RegExp(`/app/stores/${storeId}/partners$`));
  await expect(page.getByText(`${name} excluído`)).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(name) })).toHaveCount(0);
  // Its page and charts weren't asked about it on the way out.
  await expect(page.getByText("Parceiro não encontrado nesta loja.")).toHaveCount(0);

  // Its old link says it's gone (no error toast).
  await page.goto(`/app/stores/${storeId}/partners/${partnerId}`);
  await expect(page.getByText("Parceiro não encontrado")).toBeVisible();
});
