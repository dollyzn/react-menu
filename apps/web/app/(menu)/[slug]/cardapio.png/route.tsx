import { env } from "@/lib/env";
import { fetchMenu } from "../../_lib/fetch-menu";
import { MAX_MENU_PAGES, storeMenuImage } from "../../_lib/store-menu-image";

/**
 * The store's menu as pictures (`/<slug>/cardapio.png?pagina=N`, ADR 0030):
 * the WhatsApp attendant sends them, and anyone may open them. The cover
 * without `pagina`; `X-Menu-Pages` says how many there are. Prices of now.
 */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const asked = Number(new URL(request.url).searchParams.get("pagina") ?? "1");
  if (!Number.isInteger(asked) || asked < 1 || asked > MAX_MENU_PAGES) return new Response("Not found", { status: 404 });
  const menu = await fetchMenu(slug, { track: false }).catch(() => null);
  if (!menu) return new Response("Not found", { status: 404 });
  const base = env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  const image = await storeMenuImage(menu, menu.store.isDefault ? `${base}/` : `${base}/${menu.store.slug}`, asked);
  return image ?? new Response("Not found", { status: 404 });
}
