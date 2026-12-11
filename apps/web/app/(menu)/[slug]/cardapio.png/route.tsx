import { env } from "@/lib/env";
import { fetchMenu } from "../../_lib/fetch-menu";
import { storeMenuImage } from "../../_lib/store-menu-image";

/**
 * The store's menu as one picture (`/<slug>/cardapio.png`, ADR 0030): the
 * WhatsApp attendant sends it, and anyone may open it. Prices of now.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const menu = await fetchMenu(slug, { track: false }).catch(() => null);
  if (!menu) return new Response("Not found", { status: 404 });
  const base = env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  return storeMenuImage(menu, menu.store.isDefault ? `${base}/` : `${base}/${menu.store.slug}`);
}
