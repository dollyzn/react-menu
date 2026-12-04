import { request as playwrightRequest, type APIRequestContext } from "@playwright/test";
import type { PublicMenu, PublicMenuItem } from "@react-menu/contracts";
import { test, expect, apiSignIn, signIn } from "./fixtures";
import { API_URL, E2E_ADMIN } from "../playwright.config";

/** A pastry on sale with nothing to choose. */
const pastry = (menu: PublicMenu) =>
  menu.categories
    .filter((category) => category.name !== "Bebidas")
    .flatMap((category) => category.items)
    .find(
      (item: PublicMenuItem) =>
        item.isAvailable && (item.stockLeft ?? 99) > 20 && item.optionGroups.every((group) => group.minChoices === 0)
    )!;

async function staff() {
  const api = await playwrightRequest.newContext({ baseURL: API_URL });
  await apiSignIn(api, E2E_ADMIN);
  const menu = (await (await api.get("/api/v1/public/menu?preview=1")).json()).data as PublicMenu;
  return { api, menu };
}

async function place(api: APIRequestContext, menu: PublicMenu, quantity: number, name: string) {
  const placed = await api.post(`/api/v1/public/menu/${menu.store.slug}/orders`, {
    data: {
      lines: [{ itemId: pastry(menu).id, quantity }],
      customer: { name, phone: "11933332222" },
      paymentMethod: "counter",
    },
  });
  expect(placed.ok(), await placed.text()).toBeTruthy();
  return (await placed.json()).data as { publicToken: string; number: number };
}

test("the menu and the order say how long the kitchen's queue takes now", async ({ page }) => {
  const { api, menu } = await staff();
  const order = await place(api, menu, 12, `Fila ${Date.now()}`);

  // The kitchen makes eleven of them, one tap each: now it has a pace.
  const queue = (await (await api.get(`/api/v1/stores/${menu.store.id}/kitchen/queue`)).json()).data as {
    units: { lineId: number; orderNumber: number }[];
  }[];
  const lineId = queue.flatMap((batch) => batch.units).find((unit) => unit.orderNumber === order.number)!.lineId;
  for (let tap = 0; tap < 11; tap++) {
    const made = await api.post(`/api/v1/stores/${menu.store.id}/kitchen/prepare`, {
      data: { units: [{ lineId, quantity: 1 }] },
    });
    expect(made.ok(), await made.text()).toBeTruthy();
  }
  const wait = (await (await api.get(`/api/v1/public/menu/${menu.store.slug}/wait`)).json()).data;
  expect(wait.live).toBe(true);
  await api.dispose();

  await page.goto("/");
  await expect(page.getByText(/Pronto em ~\d+ min agora/).first()).toBeVisible();

  // The bag's review counts its own pastries.
  await page.getByRole("button", { name: new RegExp(`^${pastry(menu).name}, R\\$`) }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: /Adicionar/ }).click();
  await page.getByRole("button", { name: /Ver sacola/ }).click();
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByLabel("Seu nome").fill("Fila Sacola");
  await page.getByLabel("Celular (WhatsApp)").fill("11933332222");
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page.getByText(/fica pronto em cerca de \d+ min, pela fila da cozinha agora/)).toBeVisible();

  await page.goto(`/pedido/${order.publicToken}`);
  await expect(page.getByText(/Pronto em ~\d+ min · por volta das \d{2}:\d{2}/)).toBeVisible();
});

test("an order that doesn't move pulses on the board, saying for how long", async ({ page }) => {
  const { api, menu } = await staff();
  const name = `Parado ${Date.now()}`;
  const order = await place(api, menu, 1, name);
  await api.dispose();

  await signIn(page);
  await page.clock.install();
  await page.goto(`/app/stores/${menu.store.id}/orders`);
  const card = page.getByRole("article", { name: new RegExp(`^Pedido ${order.number} de ${name}`) });
  await expect(card).toBeVisible();
  await expect(card.getByText(/Parado há/)).toHaveCount(0);

  // Past the store's 15 minutes without a pastry made or a new status.
  await page.clock.fastForward("16:00");
  await expect(card.getByText(/Parado há 1[6-9] min na fila/)).toBeVisible();
  await expect(card).toHaveAccessibleName(/parado há \d+ min/);
});
