import { test, expect, signIn, createStoreViaApi, storeApi } from "./fixtures";
import { API_URL } from "../playwright.config";

test("notes stand out in the kitchen and on the board, and no choice goes missing", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const store = await createStoreViaApi(page, "Observações");
  const api = storeApi(page, store.id);
  const base = `${API_URL}/api/v1/stores/${store.id}`;
  const category = await api.post("/categories", { name: "Pastéis" });
  const cheese = await api.post(`/categories/${category.id}/items`, { name: "Pastel de Queijo", price: 20 });
  const pizza = await api.post(`/categories/${category.id}/items`, { name: "Pastel de Pizza", price: 20 });
  const mozzarella = await api.post("/addons", { name: "Mussarela", price: 0 });
  const cut = await api.post("/addons", { name: "Cortado ao meio", price: 0 });
  const rule = { minChoices: 0, maxChoices: 1 };
  await api.post("/option-groups", {
    ...rule, name: "Escolha o queijo", replacesInName: "Queijo", options: [{ addonId: mozzarella.id, price: 0 }],
  });
  await api.post("/option-groups", {
    ...rule, name: "Cortar ao meio?", appendsToName: true, options: [{ addonId: cut.id, price: 0 }],
  });
  const groups = (await (await page.request.get(`${base}/option-groups`)).json()).data as { id: string; name: string }[];
  const groupId = (name: string) => groups.find((group) => group.name === name)!.id;
  const choices = [
    { groupId: groupId("Escolha o queijo"), addonId: mozzarella.id },
    { groupId: groupId("Cortar ao meio?"), addonId: cut.id },
  ];
  for (const item of [cheese, pizza]) {
    await page.request.put(`${base}/items/${item.id}`, { data: { optionGroupIds: choices.map((choice) => choice.groupId) } });
  }
  await page.request.patch(`${base}/status`, { data: { status: "open" } });
  const order = async (name: string, line: object, notes?: string) => {
    const placed = await page.request.post(`${base}/orders`, { data: { customer: { name }, lines: [{ quantity: 1, choices, ...line }], notes } });
    expect(placed.ok()).toBeTruthy();
  };
  await order("Márcia", { itemId: cheese.id, notes: "metade brócolis" }, "vou chegar às 19h30");
  await order("Pedro", { itemId: pizza.id });

  await page.context().clearCookies();
  await signIn(page);
  await page.goto(`/app/stores/${store.id}/kitchen`, { timeout: 30_000 });
  // The name says both picks: they aren't listed again. Both notes are there.
  const now = page.getByRole("region", { name: "Fazer agora" });
  await expect(now.getByRole("heading", { name: "Pastel de Mussarela (Cortado ao meio)" })).toBeVisible();
  await expect(now.getByText("metade brócolis")).toBeVisible();
  await expect(now.getByText("Pedido: vou chegar às 19h30")).toBeVisible();
  await expect(now.getByText("Escolha o queijo")).toHaveCount(0);
  await expect(now.getByText("Cortar ao meio?")).toHaveCount(0);
  // This name has no "Queijo" to replace: the cheese stays listed.
  const next = page.getByRole("listitem").filter({ hasText: "Pastel de Pizza (Cortado ao meio)" });
  await expect(next.getByText("Escolha o queijo: Mussarela", { exact: true })).toBeVisible();

  await page.goto(`/app/stores/${store.id}/orders`, { timeout: 30_000 });
  const line = page.getByRole("listitem").filter({ hasText: "Pastel de Mussarela (Cortado ao meio)" }).last();
  await expect(line).toContainText("metade brócolis");
  await expect(line).toContainText("Pedido: vou chegar às 19h30");
  await expect(line).not.toContainText("Escolha o queijo");
  await expect(page.getByText("+ Escolha o queijo: Mussarela")).toBeVisible();
});
