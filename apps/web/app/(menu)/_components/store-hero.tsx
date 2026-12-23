"use client";

import Image from "@/components/app/image";
import { motion } from "motion/react-sync";
import { MapPin, Star, Timer } from "lucide-react";
import { Icons } from "@/components/app/icons";
import type { PublicMenu } from "@react-menu/contracts";
import { StoreHours } from "./store-hours";
import { useMenuWait, waitLabel } from "../_lib/use-menu-wait";

export function StoreHero({ store }: { store: PublicMenu["store"] }) {
  const label = waitLabel(useMenuWait(store));
  return (
    <section className="-mx-4 sm:mx-0" aria-labelledby="store-name">
      <div className="relative h-44 overflow-hidden sm:mt-4 sm:h-56 sm:rounded-2xl">
        {store.bannerUrl ? (
          <Image
            src={store.bannerUrl}
            blurDataURL={store.bannerBlur}
            alt=""
            fill
            priority
            sizes="(max-width: 768px) 100vw, 768px"
            className="object-cover"
          />
        ) : (
          // No banner yet: a brand-colored backdrop instead of another store's photo.
          <div className="absolute inset-0 bg-linear-to-br from-primary/40 via-primary/15 to-muted" />
        )}
        <div className="absolute inset-0 bg-linear-to-t from-background via-background/20 to-transparent" />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: "easeOut" }}
        className="relative mx-4 -mt-16 flex flex-col gap-4 rounded-2xl border bg-card/95 p-4 shadow-lg backdrop-blur sm:mx-6"
      >
        {/* Who: logo, name, Instagram and what the store is about. */}
        <div className="flex items-start gap-4">
          <div className="relative size-16 shrink-0 overflow-hidden rounded-xl border bg-background">
            {store.photoUrl ? (
              <Image
                src={store.photoUrl}
                blurDataURL={store.photoBlur}
                alt={`Logo ${store.name}`}
                fill
                sizes="64px"
                // In `style`, not a class: next/image fits the blurred preview by it too.
                style={{ objectFit: "contain" }}
                className="p-1"
              />
            ) : (
              <span className="flex size-full items-center justify-center bg-primary/10 text-xl font-black text-primary">
                {store.name.slice(0, 2).toUpperCase()}
              </span>
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex items-start justify-between gap-2">
              <h1 id="store-name" className="pt-0.5 text-xl leading-tight font-bold text-balance">
                {store.name}
              </h1>
              {store.instagramUrl && (
                <a
                  href={store.instagramUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Instagram da loja"
                  className="-mt-1 -mr-1 shrink-0 rounded-full p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <Icons.instagram className="size-5" />
                </a>
              )}
            </div>
            {store.description && <p className="text-sm text-pretty text-muted-foreground">{store.description}</p>}
          </div>
        </div>

        {/* Where, and the rating (a placeholder until reviews exist: see the roadmap). */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-0.5" aria-label="Avaliação 5 de 5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Star key={i} className="size-3.5 fill-amber-400 text-amber-400" aria-hidden />
            ))}
          </span>
          {store.address && (
            <span className="inline-flex min-w-0 items-center gap-1">
              <MapPin className="size-3.5 shrink-0" aria-hidden />
              {store.address}
            </span>
          )}
        </div>

        {/* Now: open or not (the week behind it) and how long an order takes. */}
        <div className="grid grid-cols-2 gap-2">
          <StoreHours store={store} />
          <div className="flex min-w-0 items-center gap-2.5 rounded-xl bg-muted/60 px-3 py-2.5">
            <Timer className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="flex min-w-0 flex-col">
              <span className="text-sm leading-tight font-semibold tabular-nums">{label.title}</span>
              <span className="text-xs text-muted-foreground">{label.detail}</span>
            </span>
          </div>
        </div>
      </motion.div>
    </section>
  );
}
