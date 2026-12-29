import type { Page } from "@playwright/test";
import { test, expect, signIn, createStoreViaApi, storeApi } from "./fixtures";
import { API_URL } from "../playwright.config";

/** Pipo at the counter, with the API's scripted model: the kitchen's queue, then ready, paid and handed over. */
test("Pipo shows the kitchen's queue, marks an order ready, receives it and hands it over", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const store = await createStoreViaApi(page, "Pipo no balcão");
  const api = storeApi(page, store.id);
  const base = `${API_URL}/api/v1/stores/${store.id}`;
  const pastries = await api.post("/categories", { name: "Pastéis" });
  const drinks = await api.post("/categories", { name: "Bebidas", requiresPreparation: false });
  const carne = await api.post(`/categories/${pastries.id}/items`, { name: "Pastel de Carne", price: 15 });
  const coca = await api.post(`/categories/${drinks.id}/items`, { name: "Coca-Cola", price: 6 });
  await page.request.patch(`${base}/status`, { data: { status: "open" } });
  const placed = await page.request.post(`${base}/orders`, {
    data: {
      customer: { name: "Márcia" },
      lines: [
        { itemId: carne.id, quantity: 2, notes: "bem passado" },
        { itemId: coca.id, quantity: 1 },
      ],
      notes: "chego às 19h30",
    },
  });
  const { number } = (await placed.json()).data as { number: number };

  const { sheet, ask, approve } = await openPipo(page, store.id);

  await ask("O que falta fazer na cozinha?");
  await expect(sheet.getByRole("heading", { name: "Fila da cozinha" })).toBeVisible();
  await expect(sheet.getByText("2 unidades para fazer · 1 lote")).toBeVisible();
  // The notes stand out, as on the kitchen's screen.
  await expect(sheet.getByText("bem passado")).toBeVisible();
  await expect(sheet.getByText("Pedido: chego às 19h30")).toBeVisible();

  await ask(`Marca o pedido ${number} como pronto`);
  await expect(sheet.getByText(`Marcar o pedido #${number} (Márcia) como pronto`)).toBeVisible();
  await expect(sheet.getByText("Falta fazer: 2× Pastel de Carne")).toBeVisible();
  await approve();
  await expect(sheet.getByText(`Pronto: o pedido #${number} está pronto para retirada.`)).toBeVisible();

  // Not paid: it doesn't leave, and Pipo says why.
  await ask(`Entrega o pedido ${number}`);
  await expect(sheet.getByText(/Falta receber R\$\s36,00/)).toBeVisible();

  await ask(`O pedido ${number} pagou no pix e levou`);
  await expect(sheet.getByText(new RegExp(`Receber R\\$\\s36,00 no Pix e entregar: pedido #${number} \\(Márcia\\)`))).toBeVisible();
  // The drink never went through the kitchen: a reminder to pick it up.
  await expect(sheet.getByText("Não passa pela cozinha, confira se vai junto: 1× Coca-Cola")).toBeVisible();
  await approve();
  await expect(sheet.getByText(/recebidos do pedido #\d+, já entregue/)).toBeVisible();

  // The board followed: nothing left in progress.
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page.getByText("Nada para entregar.")).toBeVisible();
  const orders = (await (await page.request.get(`${base}/orders`)).json()).data as { status: string; counterMethod: string }[];
  expect(orders).toMatchObject([{ status: "completed", counterMethod: "pix" }]);
});

/** Opens Pipo on the orders board: asking, and approving the card that waits. */
async function openPipo(page: Page, storeId: string) {
  await page.context().clearCookies();
  await signIn(page);
  await page.goto(`/app/stores/${storeId}/orders`, { timeout: 30_000 });
  await page.getByRole("button", { name: "Abrir o Pipo" }).click();
  const sheet = page.getByRole("dialog", { name: /Pipo/ });
  return {
    sheet,
    ask: async (text: string) => {
      const field = sheet.getByLabel("Mensagem para o assistente");
      await field.fill(text);
      await field.press("Enter");
    },
    approve: () => sheet.getByRole("button", { name: "Aprovar" }).click(),
  };
}

test("Pipo gives a discount with a surcharge, leaves an order to pay later and receives what a customer owes", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const store = await createStoreViaApi(page, "Pipo no caixa");
  const api = storeApi(page, store.id);
  const base = `${API_URL}/api/v1/stores/${store.id}`;
  const pastries = await api.post("/categories", { name: "Pastéis" });
  const carne = await api.post(`/categories/${pastries.id}/items`, { name: "Pastel de Carne", price: 18 });
  await page.request.patch(`${base}/status`, { data: { status: "open" } });
  const sell = async (extra: object = {}) => {
    const placed = await page.request.post(`${base}/orders`, {
      data: { customer: { name: "Márcia", phone: "75999994521" }, lines: [{ itemId: carne.id, quantity: 2 }], ...extra },
    });
    expect(placed.ok()).toBeTruthy();
    return ((await placed.json()).data as { number: number }).number;
  };
  const number = await sell();
  await sell({ payLater: true });

  const { sheet, ask, approve } = await openPipo(page, store.id);
  await ask(`Dá 10% de desconto no pedido ${number} e cobra 2 reais de embalagem`);
  await expect(
    sheet.getByText(new RegExp(`Desconto de R\\$\\s3,60 e acréscimo de R\\$\\s2,00 no pedido #${number} \\(Márcia\\)`))
  ).toBeVisible();
  await expect(sheet.getByText("Acréscimo · embalagem")).toBeVisible();
  await approve();
  await expect(sheet.getByText(/agora custa R\$\s34,40/)).toBeVisible();

  await ask(`Deixa o pedido ${number} para pagar depois`);
  await expect(sheet.getByText(`Deixar o pedido #${number} (Márcia) para pagar depois`)).toBeVisible();
  // The phone never shows whole here.
  await expect(sheet.getByText(/R\$\s34,40 ficam em aberto \(telefone •• 4521\)/)).toBeVisible();
  await approve();
  await expect(sheet.getByText(`Pronto: o pedido #${number} ficou para pagar depois.`)).toBeVisible();

  await ask("Quem está com fiado em aberto?");
  await expect(sheet.getByText(/^2 pedidos · R\$\s70,40 a receber$/)).toBeVisible();

  await ask("Recebe o fiado da Márcia no pix");
  await expect(sheet.getByText(/Receber R\$\s70,40 no Pix de Márcia: 2 pedidos/)).toBeVisible();
  await approve();
  await expect(sheet.getByText(/70,40 recebidos de 2 pedido/)).toBeVisible();
  const orders = (await (await page.request.get(`${base}/orders`)).json()).data as { paymentStatus: string }[];
  expect(orders.map((order) => order.paymentStatus)).toEqual(["paid", "paid"]);
});
