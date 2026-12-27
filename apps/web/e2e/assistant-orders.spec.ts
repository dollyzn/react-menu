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

  await page.context().clearCookies();
  await signIn(page);
  await page.goto(`/app/stores/${store.id}/orders`, { timeout: 30_000 });
  await page.getByRole("button", { name: "Abrir o Pipo" }).click();
  const sheet = page.getByRole("dialog", { name: /Pipo/ });
  const ask = async (text: string) => {
    const field = sheet.getByLabel("Mensagem para o assistente");
    await field.fill(text);
    await field.press("Enter");
  };
  const approve = () => sheet.getByRole("button", { name: "Aprovar" }).click();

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
