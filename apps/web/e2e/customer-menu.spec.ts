import { request as playwrightRequest } from "@playwright/test";
import type { PublicMenu, PublicMenuItem } from "@react-menu/contracts";
import { test, expect, slowClick, apiSignIn } from "./fixtures";
import { API_URL, E2E_ADMIN } from "../playwright.config";

/** An item on sale with nothing to choose (earlier specs may have used up the first ones' stock). */
const ready = (item: PublicMenuItem) =>
  item.isAvailable && (item.stockLeft ?? 99) > 4 && item.optionGroups.every((group) => group.minChoices === 0);

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");


/** The demo seed makes JJ Pastéis the default store (served at "/"). */
test.describe("Customer menu", () => {
  test("browse, customize a pastry, check out and track the order", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "JJ Pastéis", level: 1 })).toBeVisible();
    // Banner and logo come from the seed, stored on the API's Drive disk.
    for (const image of await page.locator('section[aria-labelledby="store-name"] img').all()) {
      await expect(image).toHaveAttribute("src", /\/uploads\/(banners|photos)\//);
      await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    }
    await page.screenshot({ path: "test-results/menu-home.png", fullPage: false, caret: "initial" });

    await page.getByRole("searchbox", { name: "Buscar no cardápio" }).fill("carne com queijo");
    const card = page.getByRole("button", { name: /Pastel de Carne com Queijo/ });
    await expect(card).toBeVisible();
    await card.click();

    const detail = page.getByRole("dialog");
    // The cheese is required (and included); bacon is an add-on (+ R$ 5).
    await detail.getByRole("group", { name: "Escolha o queijo" }).getByText("Catupiry", { exact: true }).click();
    await detail.getByText("Bacon", { exact: true }).click();
    await detail.getByRole("textbox", { name: /observação/i }).fill("bem passado");
    await detail.getByRole("button", { name: "Aumentar quantidade" }).click();
    await page.screenshot({ path: "test-results/menu-item-detail.png", caret: "initial" });
    await detail.getByRole("button", { name: /Adicionar/ }).click();

    // (20 + 5) × 2
    const bagButton = page.getByRole("button", { name: /Ver sacola/ });
    await expect(bagButton).toContainText("50,00");
    await bagButton.click();
    await page.screenshot({ path: "test-results/menu-bag.png", caret: "initial" });
    await page.getByRole("button", { name: "Continuar" }).click();

    await page.getByLabel("Seu nome").fill("Ana Cliente");
    await page.getByLabel("Celular (WhatsApp)").fill("11987654321");
    await expect(page.getByLabel("Celular (WhatsApp)")).toHaveValue("(11) 98765-4321");
    await page.getByRole("button", { name: "Continuar" }).click();

    // Review step: who picks up, what was ordered, how to pay.
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Ana Cliente")).toBeVisible();
    await expect(dialog.getByText("Como você prefere pagar?")).toBeVisible();
    await page.screenshot({ path: "test-results/menu-checkout.png", caret: "initial" });
    await page.getByText("Pagar na retirada", { exact: true }).click();
    await page.getByRole("button", { name: /Fazer pedido/ }).click();

    await expect(page).toHaveURL(/\/pedido\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { name: "Recebemos seu pedido!" })).toBeVisible();
    await expect(page.getByText("2× Pastel de Carne com Queijo", { exact: true })).toBeVisible();
    await page.screenshot({ path: "test-results/order-tracking.png", fullPage: true, caret: "initial" });

    // The device remembers the order: "Meus pedidos" shows it in progress.
    await page.goto("/");
    await page.getByRole("link", { name: /Meus pedidos/ }).click();
    await expect(page).toHaveURL(/\/pedidos$/);
    await expect(page.getByRole("heading", { name: "Em andamento" })).toBeVisible();
    await expect(page.getByRole("article", { name: /Na fila da cozinha/ })).toBeVisible();
    await page.screenshot({ path: "test-results/order-history.png", fullPage: true, caret: "initial" });

    // A returning customer skips the details step.
    await page.goto("/");
    await page.getByRole("button", { name: /^Pastel de Carne, R\$/ }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: /Adicionar/ }).click();
    await page.getByRole("button", { name: /Ver sacola/ }).click();
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page.getByRole("dialog").getByText("Como você prefere pagar?")).toBeVisible();
  });

  test("scrolling down the menu is never pulled back up", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "JJ Pastéis", level: 1 })).toBeVisible();
    await page.mouse.move(400, 400);

    // Each step crosses categories, which moves the active chip in the nav.
    const positions: number[] = [];
    for (let step = 0; step < 12; step++) {
      await page.mouse.wheel(0, 250);
      await page.waitForTimeout(150);
      positions.push(await page.evaluate(() => window.scrollY));
    }
    await page.waitForTimeout(600);
    positions.push(await page.evaluate(() => window.scrollY));

    for (let i = 1; i < positions.length; i++) {
      expect(positions[i], `scroll positions ${positions.join(", ")}`).toBeGreaterThanOrEqual(positions[i - 1]);
    }
    expect(positions.at(-1)).toBeGreaterThan(1000);
  });

  test("on a phone, the bag opens right after adding (no toast in the way)", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const phone = await context.newPage();
    await phone.goto("/");
    await phone.getByRole("button", { name: /^Pastel de Carne, R\$/ }).first().click();
    await phone.getByRole("dialog").getByRole("button", { name: /Adicionar/ }).click();
    await phone.getByRole("button", { name: /Ver sacola/ }).click({ timeout: 5000 });
    await expect(phone.getByRole("button", { name: "Continuar" })).toBeVisible();
    await context.close();
  });

  test("header icons come in the server HTML (nothing pops in after F5)", async ({ page }) => {
    const html = await (await page.request.get("/")).text();
    expect(html).toContain('aria-label="Alternar tema"');
    expect(html).toContain('aria-label="Meus pedidos"');
  });

  test("the search's ✕ clears it, wherever it is pressed", async ({ page }) => {
    await page.goto("/");
    const search = page.getByRole("searchbox", { name: "Buscar no cardápio" });
    // The press effect used to move the button out from under the pointer: top and bottom edges.
    for (const y of [2, 22]) {
      await search.fill("carne");
      await slowClick(page.getByRole("button", { name: "Limpar busca" }), { x: 12, y });
      await expect(search).toHaveValue("");
    }
  });

  test("photos show a blurred preview while they load, from the server's first HTML", async ({ page }) => {
    const html = await (await page.request.get("/")).text();
    // next/image puts the API's tiny WebP (inside an SVG blur) as the image's background.
    expect(html).toMatch(/background-image:url\(&quot;data:image\/svg\+xml[^"]*data:image\/webp;base64/);
  });
  test("the search understands how customers ask: sem carne, doce, sem açúcar", async ({ page }) => {
    await page.goto("/");
    const search = page.getByRole("searchbox", { name: "Buscar no cardápio" });
    const card = (name: string) => page.getByRole("button", { name: new RegExp(`^${name}, R\\$`) });

    await search.fill("sem carne");
    await expect(page.getByText("Entendi:")).toBeVisible();
    await expect(page.getByText("Sem carne, frango, embutidos ou frutos do mar")).toBeVisible();
    await expect(card("Pastel de Brócolis")).toBeVisible();
    await expect(card("Pastel de Carne")).toHaveCount(0);
    await expect(card("Pastel de Salmão")).toHaveCount(0);
    // It asks for food: no drinks.
    await expect(card("Coca-Cola Original lata 350 ml")).toHaveCount(0);

    await search.fill("doces");
    await expect(card("Pastel de Nutella")).toBeVisible();
    await expect(card("Pastel de Carne")).toHaveCount(0);

    // What the menu itself says "sem": the zero-sugar drinks, not every item without sugar.
    await search.fill("sem açúcar");
    await expect(page.getByText("Sem açúcar", { exact: true })).toBeVisible();
    await expect(card("Coca-Cola Zero lata 350 ml")).toBeVisible();
    await expect(card("Coca-Cola Original lata 350 ml")).toHaveCount(0);
    await expect(card("Pastel de Brócolis")).toHaveCount(0);

    // "ou" is either; what menus don't state isn't filtered, and the menu says so.
    await search.fill("carne ou frango");
    await expect(card("Pastel de Carne")).toBeVisible();
    await expect(card("Pastel de Frango")).toBeVisible();
    await search.fill("sem glúten");
    await expect(page.getByText("O cardápio não informa “sem glúten”", { exact: false })).toBeVisible();
    await expect(page.getByText("Confirme com a loja", { exact: false })).toBeVisible();
    await expect(card("Pastel de Carne")).toBeVisible();

    // Plurals and words in any order still work.
    await search.fill("pastéis queijo carne");
    await expect(card("Pastel de Carne com Queijo")).toBeVisible();
    await expect(page.getByText("Entendi:")).toHaveCount(0);
  });

  test("today's best sellers say so on the menu", async ({ page }) => {
    const api = await playwrightRequest.newContext({ baseURL: API_URL });
    const menu = (await (await api.get("/api/v1/public/menu")).json()).data as PublicMenu;
    const item = menu.categories.flatMap((category) => category.items).find(ready)!;
    // Four units sold today: among the day's top three (or already there).
    const placed = await api.post(`/api/v1/public/menu/${menu.store.slug}/orders`, {
      data: { lines: [{ itemId: item.id, quantity: 4 }], customer: { name: `Selo ${Date.now()}`, phone: "11955554444" }, paymentMethod: "counter" },
    });
    expect(placed.ok(), await placed.text()).toBeTruthy();
    const after = (await (await api.get("/api/v1/public/menu")).json()).data as PublicMenu;
    await api.dispose();
    const popular = after.categories.flatMap((category) => category.items).filter((candidate) => candidate.popularToday);
    // The top three, and those tied with the third (up to five).
    expect(popular.length).toBeGreaterThan(0);
    expect(popular.length).toBeLessThanOrEqual(5);
    // A sold-out card hides its badges: one still on sale, the one ordered here if it is among them.
    const shown = popular.find((candidate) => candidate.id === item.id) ?? popular.find((candidate) => candidate.isAvailable)!;

    await page.goto("/");
    const card = page.getByRole("button", { name: new RegExp(`^${escape(shown.name)}, .*mais pedido hoje`) }).first();
    await expect(card).toBeVisible();
    await expect(card.getByText("Mais pedido hoje")).toBeVisible();
  });

  test("a device that ordered the same thing twice gets it first in “Peça novamente”, in one tap", async ({ page }) => {
    test.slow();
    const api = await playwrightRequest.newContext({ baseURL: API_URL });
    const menu = (await (await api.get("/api/v1/public/menu")).json()).data as PublicMenu;
    // A drink: ready at once, so the staff can hand it over without the kitchen.
    const drink = menu.categories.find((category) => category.name === "Bebidas")!.items.find(ready)!;
    const name = `Sempre ${Date.now()}`;
    const card = page.getByRole("button", { name: new RegExp(`^${escape(drink.name)}, R\\$`) }).first();

    for (let time = 0; time < 2; time++) {
      await page.goto("/");
      await card.click();
      await page.getByRole("dialog").getByRole("button", { name: /Adicionar/ }).click();
      await page.getByRole("button", { name: /Ver sacola/ }).click();
      await page.getByRole("button", { name: "Continuar" }).click();
      if (time === 0) {
        await page.getByLabel("Seu nome").fill(name);
        await page.getByLabel("Celular (WhatsApp)").fill("11944443333");
        await page.getByRole("button", { name: "Continuar" }).click();
      }
      await page.getByText("Pagar na retirada", { exact: true }).click();
      await page.getByRole("button", { name: /Fazer pedido/ }).click();
      await expect(page).toHaveURL(/\/pedido\//);
    }

    // Not delivered yet: nothing to repeat.
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "JJ Pastéis", level: 1 })).toBeVisible();
    await expect(page.getByRole("region", { name: "Peça novamente" })).toHaveCount(0);

    // The counter takes the money and hands both over.
    await apiSignIn(api, E2E_ADMIN);
    const live = (await (await api.get(`/api/v1/stores/${menu.store.id}/orders`, { params: { customerName: name } })).json()).data as {
      id: string;
      customerName: string;
    }[];
    const mine = live.filter((order) => order.customerName === name);
    expect(mine).toHaveLength(2);
    for (const order of mine) {
      const paid = await api.post(`/api/v1/stores/${menu.store.id}/orders/${order.id}/payment`, { data: { method: "cash" } });
      expect(paid.ok(), await paid.text()).toBeTruthy();
      const done = await api.post(`/api/v1/stores/${menu.store.id}/orders/${order.id}/complete`);
      expect(done.ok(), await done.text()).toBeTruthy();
    }
    await api.dispose();

    await page.reload();
    const usual = page
      .getByRole("region", { name: "Peça novamente" })
      .getByRole("article", { name: `Seu pedido de sempre: 1× ${drink.name}` });
    await expect(usual).toContainText(drink.name);
    await expect(usual).toContainText("O de sempre · 2 vezes");
    await usual.getByRole("button", { name: /^Adicionar à sacola/ }).click();
    // Back in the bag, opened.
    await expect(page.getByRole("dialog").getByText(drink.name)).toBeVisible();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Continuar" })).toBeVisible();

    // Closed, a second tap on the same page opens it again (two of them now).
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await usual.getByRole("button", { name: /^Adicionar à sacola/ }).click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Continuar" })).toBeVisible();
  });
});
