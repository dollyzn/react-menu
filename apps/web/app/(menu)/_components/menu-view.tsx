"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { formatWhen } from "@/lib/opening-hours";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react-sync";
import { Info, SearchX, Sparkles, Store as StoreIcon, UtensilsCrossed } from "lucide-react";
import type { PublicMenu, PublicMenuItem } from "@react-menu/contracts";
import { searchMenu } from "@/lib/menu-search";
import { MenuTopBar } from "./menu-top-bar";
import { StoreHero } from "./store-hero";
import { CategoryNav, categoryAnchor } from "./category-nav";
import { MenuItemCard } from "./menu-item-card";
import { ItemDetail } from "./item-detail";
import { Cart } from "./cart/cart";
import { OrderAgain } from "./order-again";
import { InstallAppCard } from "@/components/app/pwa/install-app";
import { countVisit } from "@/lib/install-prompt-storage";
import { useAppSelector } from "@/redux/hooks";


/** How often an open menu reads availability again. */
const MENU_REFRESH_MS = 2 * 60 * 1000;
export function MenuView({ menu }: { menu: PublicMenu }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<PublicMenuItem | null>(null);
  // Invite to install only customers who came back or already ordered. Only
  // read on the client; the invitation never renders during SSR/hydration.
  const [visits] = useState(() => (typeof window === "undefined" ? 0 : countVisit()));
  const hasOrdered = useAppSelector((state) => state.customer.recentOrders.length > 0);
  const router = useRouter();
  // On a schedule: refresh the menu when the store opens or closes, so the
  // page never offers ordering after closing (or keeps saying "fechado").
  const changeAt = menu.store.isOpen ? menu.store.closesAt : menu.store.opensAt;
  useEffect(() => {
    if (!changeAt) return;
    const wait = new Date(changeAt).getTime() - Date.now() + 1000;
    if (wait <= 0 || wait > 12 * 60 * 60 * 1000) return;
    const timer = window.setTimeout(() => router.refresh(), wait);
    return () => window.clearTimeout(timer);
  }, [changeAt, router]);
  // Availability changes as the store sells (an item runs out): read it again
  // when the customer comes back to the page, and every few minutes while it
  // is open. The API refuses a sold-out item at checkout anyway.
  useEffect(() => {
    const visible = () => document.visibilityState === "visible";
    const onVisible = () => visible() && router.refresh();
    const timer = window.setInterval(() => visible() && router.refresh(), MENU_REFRESH_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router]);
  /** The bag works out "Leve N, pague M" with the menu's items. */
  const itemsById = useMemo(
    () => new Map(menu.categories.flatMap((category) => category.items.map((item) => [item.id, item]))),
    [menu]
  );
  const stock = useMemo(
    () =>
      Object.fromEntries(
        menu.categories.flatMap((category) => category.items.map((item) => [item.id, item.stockLeft]))
      ),
    [menu]
  );

  // Results start at the top of the list; don't leave the customer halfway
  // down a filtered page.
  const search = (value: string) => {
    setQuery(value);
    window.scrollTo({ top: 0 });
  };

  // Words in any order, plurals, options, "sem carne", "doce"… (lib/menu-search.ts).
  const { categories, understood, unknown, caveat } = useMemo(
    () =>
      query.trim()
        ? searchMenu(menu.categories, query)
        : { categories: menu.categories, understood: [], unknown: [], caveat: false },
    [menu.categories, query]
  );

  return (
    <div className="min-h-svh bg-background">
      <MenuTopBar storeName={menu.store.name} storeSlug={menu.store.slug} query={query} onQueryChange={search} />

      <main className="mx-auto max-w-3xl px-4 pb-36">
        <AnimatePresence initial={false}>
          {!query && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
            >
              <StoreHero store={menu.store} />
            </motion.div>
          )}
        </AnimatePresence>

        {!query && <OrderAgain storeSlug={menu.store.slug} categories={menu.categories} />}

        {!query && (
          <InstallAppCard
            context="menu"
            when={visits >= 2 || hasOrdered}
            title="Peça mais rápido pelo app"
            description={`Instale o cardápio da ${menu.store.name}: abre em um toque e seus pedidos ficam à mão.`}
            className="mt-4"
          />
        )}

        {!menu.store.isOpen && (
          <div className="mt-4 flex items-center gap-3 rounded-xl border border-dashed p-3 text-sm text-muted-foreground">
            <StoreIcon className="size-5 shrink-0" />
            <span suppressHydrationWarning>
              Estamos fechados agora
              {menu.store.opensAt ? ` e abrimos ${formatWhen(menu.store.opensAt)}` : ""}. Você pode olhar o
              cardápio, e os pedidos voltam quando abrirmos.
            </span>
          </div>
        )}

        {/* Always there, so screen readers announce what the search understood. */}
        <div aria-live="polite">
          {understood.length > 0 && (
            <p className="mt-4 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
              <Sparkles className="size-4 text-primary" aria-hidden />
              Entendi:
              {understood.map((label) => (
                <span key={label} className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                  {label}
                </span>
              ))}
            </p>
          )}
          {unknown.length > 0 && (
            <p className="mt-2 text-sm text-muted-foreground">
              O cardápio não informa {unknown.map((label) => `“${label.toLowerCase()}”`).join(" nem ")}: os itens abaixo
              não foram filtrados.
            </p>
          )}
          {caveat && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Info className="size-3.5 shrink-0" aria-hidden />
              Pelo que as descrições dizem. Tem alergia ou restrição? Confirme com a loja.
            </p>
          )}
        </div>

        {/* Direct child of <main>: a wrapper would stop it from sticking. */}
        <CategoryNav categories={categories} className="mt-4" />

        {categories.length === 0 && !query ? (
          // A store still setting up its menu (no search involved).
          <div className="flex flex-col items-center gap-2 py-16 text-center text-muted-foreground">
            <UtensilsCrossed className="size-10" />
            <p className="font-medium text-foreground">O cardápio está sendo preparado</p>
            <p className="text-sm">Volte em breve para fazer seu pedido.</p>
          </div>
        ) : categories.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-16 text-center text-muted-foreground">
            <SearchX className="size-10" />
            <p className="font-medium text-foreground">Nada encontrado para “{query}”</p>
            <p className="text-sm">Tente outro nome ou ingrediente, ou algo como “sem carne” ou “doce”.</p>
          </div>
        ) : (
          <div className="mt-6 flex flex-col gap-10">
            {categories.map((category) => (
              <section
                key={category.id}
                id={categoryAnchor(category.id)}
                data-category={category.id}
                aria-labelledby={`${categoryAnchor(category.id)}-title`}
                className="scroll-mt-32"
              >
                <h2 id={`${categoryAnchor(category.id)}-title`} className="text-xl font-bold">
                  {category.name}
                </h2>
                {category.description && (
                  <p className="mt-1 text-sm text-muted-foreground">{category.description}</p>
                )}
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {category.items.map((item) => (
                    <MenuItemCard key={item.id} item={item} onSelect={setSelected} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}

        <footer className="mt-16 flex justify-center gap-4 text-xs text-muted-foreground">
          <Link href="/privacy" className="underline-offset-4 hover:underline">
            Privacidade
          </Link>
          <Link href="/terms" className="underline-offset-4 hover:underline">
            Termos de uso
          </Link>
        </footer>
      </main>

      <ItemDetail
        item={selected}
        storeSlug={menu.store.slug}
        storeOpen={menu.store.isOpen}
        onClose={() => setSelected(null)}
      />
      <Cart store={menu.store} stock={stock} items={itemsById} />
    </div>
  );
}
