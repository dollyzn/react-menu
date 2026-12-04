"use client";

import { useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { format, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import { UtensilsCrossed } from "lucide-react";
import type { PublicMenuCategory, PublicMenuItem, PublicOrderSummary } from "@react-menu/contracts";
import Image from "@/components/app/image";
import { Button } from "@/components/ui/button";
import { Carousel, CarouselContent, CarouselItem, CarouselNext, CarouselPrevious } from "@/components/ui/carousel";
import { useRehydrated } from "@/hooks/use-rehydrated";
import { cn } from "@/lib/utils";
import { useGetOrderHistoryQuery } from "@/redux/features/public/publicApi";
import { useAppSelector } from "@/redux/hooks";
import { formatCurrencyBRL } from "@/utils/string";
import { useReorder } from "../_lib/customer-orders";

/** Cards in the carousel, at most. */
const MAX_CARDS = 6;
/** Lines written on a card; the rest are "+ N itens". */
const SHOWN_LINES = 2;

/** What an order had, the same way whatever the order of its lines: "1× Coca-Cola · 2× Pastel de Carne". */
const contentsOf = (order: PublicOrderSummary) =>
  [...order.items]
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR") || a.quantity - b.quantity)
    .map((item) => `${item.quantity}× ${item.name}`)
    .join(" · ");

/** The same, add-ons and picks included: two orders are "the same" only if this matches. */
const sameAs = (order: PublicOrderSummary) =>
  order.items
    .map((item) => `${item.quantity}× ${item.name} [${[...(item.details ?? [])].sort().join(", ")}]`)
    .sort()
    .join(" · ");

export type PastOrder = { order: PublicOrderSummary; times: number };

/**
 * This device's delivered orders at this store, one card per distinct order
 * (its newest, the one asked again: its add-ons and notes), the most
 * repeated first, then the newest. The first one is "de sempre" when it was
 * ordered two or more times. Pure.
 */
export function pastOrders(orders: PublicOrderSummary[], storeSlug: string): PastOrder[] {
  const delivered = orders
    .filter((order) => order.store.slug === storeSlug && order.status === "completed" && order.items.length > 0)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const kinds = new Map<string, PastOrder>();
  for (const order of delivered) {
    const key = sameAs(order);
    const seen = kinds.get(key);
    kinds.set(key, { order: seen?.order ?? order, times: (seen?.times ?? 0) + 1 });
  }
  return [...kinds.values()]
    .sort((a, b) => b.times - a.times || b.order.createdAt.localeCompare(a.order.createdAt))
    .slice(0, MAX_CARDS);
}

/**
 * "Peça novamente" on the menu's first screen, for a device that already
 * ordered here: a carousel of its past orders (photos of what it had, from
 * today's menu), each back in the bag in one tap with today's prices
 * (`useReorder`: what is gone is left out and said). Only after the
 * device's orders are read (nothing in the server's HTML).
 */
export function OrderAgain({ storeSlug, categories }: { storeSlug: string; categories: PublicMenuCategory[] }) {
  const rehydrated = useRehydrated();
  const reduce = useReducedMotion();
  // The same request as the header's "Meus pedidos" (one cache entry).
  const recent = useAppSelector((state) => state.customer.recentOrders);
  const tokenMap = useAppSelector((state) => state.customer.tokens);
  const tokens = recent.map((order) => order.publicToken);
  const links = Object.entries(tokenMap ?? {}).map(([slug, token]) => ({ storeSlug: slug, token }));
  const { data } = useGetOrderHistoryQuery(
    { tokens, links },
    { skip: !rehydrated || (tokens.length === 0 && links.length === 0) }
  );
  const past = data ? pastOrders(data.orders, storeSlug) : [];
  const menuItems = useMemo(
    () => new Map(categories.flatMap((category) => category.items).map((item) => [item.id, item])),
    [categories]
  );

  return (
    <AnimatePresence initial={false}>
      {past.length > 0 && (
        <motion.section
          key="order-again"
          aria-labelledby="order-again-title"
          initial={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
          animate={reduce ? { opacity: 1 } : { opacity: 1, height: "auto" }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
          // Edge to edge on a phone (the next card peeks in, saying there is more);
          // the clip is for the opening animation.
          className="-mx-4 overflow-hidden sm:mx-0"
        >
          {/* Dragged with a finger or the mouse (Embla); arrows beside the title on a computer. */}
          <Carousel opts={{ align: "start", dragFree: true, containScroll: "trimSnaps" }} aria-label="Seus pedidos anteriores">
            <div className="mt-6 flex items-center justify-between gap-2 px-4 sm:px-0">
              <h2 id="order-again-title" className="text-xl font-bold">
                Peça novamente
              </h2>
              {past.length > 1 && (
                <div className="hidden gap-2 sm:flex">
                  <CarouselPrevious className="static translate-y-0" />
                  <CarouselNext className="static translate-y-0" />
                </div>
              )}
            </div>
            <CarouselContent className="mt-3 ml-0 px-4 pb-1 sm:px-0">
              {past.map((entry, index) => (
                <CarouselItem key={entry.order.publicToken} className="basis-auto pr-3 pl-0">
                  <PastOrderCard
                    entry={entry}
                    usual={index === 0 && entry.times >= 2}
                    storeSlug={storeSlug}
                    menuItems={menuItems}
                  />
                </CarouselItem>
              ))}
            </CarouselContent>
          </Carousel>
        </motion.section>
      )}
    </AnimatePresence>
  );
}

function PastOrderCard({
  entry: { order, times },
  usual,
  storeSlug,
  menuItems,
}: {
  entry: PastOrder;
  usual: boolean;
  storeSlug: string;
  menuItems: Map<string, PublicMenuItem>;
}) {
  const pathname = usePathname();
  const reorder = useReorder();
  const [busy, setBusy] = useState(false);
  const contents = contentsOf(order);
  // In the order they were added: the first one leads (its photo is the big one).
  const lines = order.items;
  const more = lines.length - SHOWN_LINES;
  // One photo per item still on the menu, in the order of the lines.
  const photos = [
    ...new Map(
      lines.flatMap((line) => {
        const item = line.itemId ? menuItems.get(line.itemId) : undefined;
        return item?.photoUrl ? [[item.id, item] as const] : [];
      })
    ).values(),
  ];

  const again = async () => {
    setBusy(true);
    await reorder(order.publicToken, storeSlug, pathname);
    setBusy(false);
  };

  return (
    <article
      aria-label={usual ? `Seu pedido de sempre: ${contents}` : `Pedido de ${format(parseISO(order.createdAt), "d 'de' MMMM", { locale: ptBR })}: ${contents}`}
      className="flex h-full w-[min(20rem,82vw)] gap-3 rounded-2xl border bg-card p-3 select-none"
    >
      <PhotoGrid photos={photos} />
      <div className="flex min-w-0 flex-1 flex-col">
        <p className={cn("text-xs font-semibold", usual ? "text-primary" : "text-muted-foreground")}>
          {usual
            ? `O de sempre · ${times} vezes`
            : times > 1
              ? `Pedido ${times} vezes`
              : format(parseISO(order.createdAt), "d 'de' MMM", { locale: ptBR })}
        </p>
        <ul className="mt-1 flex flex-col gap-1">
          {lines.slice(0, SHOWN_LINES).map((line, index) => (
            <li key={index} className="flex min-w-0 items-center gap-2 text-sm">
              <span className="flex size-5 shrink-0 items-center justify-center rounded bg-muted text-xs font-medium tabular-nums">
                {line.quantity}
              </span>
              <span className="truncate">{line.name}</span>
            </li>
          ))}
        </ul>
        {more > 0 && (
          <p className="mt-1 text-sm text-muted-foreground">
            + {more} {more === 1 ? "item" : "itens"}
          </p>
        )}
        <p className="mt-auto pt-2 font-semibold tabular-nums">{formatCurrencyBRL(order.total)}</p>
        <Button
          variant="link"
          size="sm"
          className="h-auto justify-start p-0 font-semibold"
          loading={busy}
          aria-label={`Adicionar à sacola: ${contents}`}
          onClick={() => void again()}
        >
          Adicionar à sacola
        </Button>
      </div>
    </article>
  );
}

/** Up to four photos of the order's items: one fills it, two side by side, three with a tall first, four in a square. */
function PhotoGrid({ photos }: { photos: PublicMenuItem[] }) {
  const shown = photos.slice(0, 4);
  const hidden = photos.length - shown.length;
  return (
    <div
      aria-hidden
      className={cn(
        // As tall as the card (its lines and button), never under a square.
        "grid min-h-28 w-28 shrink-0 gap-0.5 self-stretch overflow-hidden rounded-xl bg-muted",
        shown.length >= 2 && "grid-cols-2",
        shown.length >= 3 && "grid-rows-2"
      )}
    >
      {shown.length === 0 ? (
        <span className="flex items-center justify-center text-muted-foreground">
          <UtensilsCrossed className="size-7 opacity-50" />
        </span>
      ) : (
        shown.map((item, index) => (
          <span
            key={item.id}
            className={cn("relative overflow-hidden", shown.length === 3 && index === 0 && "row-span-2")}
          >
            <Image
              src={item.photoUrl!}
              blurDataURL={item.photoBlur}
              alt=""
              fill
              sizes="112px"
              draggable={false}
              className="object-cover"
            />
            {hidden > 0 && index === shown.length - 1 && (
              <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-sm font-semibold text-white">
                +{hidden}
              </span>
            )}
          </span>
        ))
      )}
    </div>
  );
}
