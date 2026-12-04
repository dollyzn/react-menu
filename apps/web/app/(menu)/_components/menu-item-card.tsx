"use client";

import Image from "@/components/app/image";
import { motion, useReducedMotion } from "motion/react";
import { Flame, ImageOff, Plus, Sparkles } from "lucide-react";
import type { PublicMenuItem } from "@react-menu/contracts";
import { formatCurrencyBRL } from "@/utils/string";
import { cn } from "@/lib/utils";
import { stockHint } from "@/lib/stock";

interface MenuItemCardProps {
  item: PublicMenuItem;
  onSelect: (item: PublicMenuItem) => void;
}

/** The "Mais pedido hoje" flame, flickering from its base (still when motion is reduced). */
function LiveFlame() {
  const reduce = useReducedMotion();
  return (
    <motion.span
      aria-hidden
      className="inline-flex origin-bottom"
      animate={reduce ? undefined : { scaleY: [1, 1.18, 0.94, 1.1, 1], scaleX: [1, 0.92, 1.05, 0.96, 1], rotate: [0, -6, 4, -3, 0] }}
      transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
    >
      <Flame className="size-3 fill-current/30" />
    </motion.span>
  );
}

export function MenuItemCard({ item, onSelect }: MenuItemCardProps) {
  const disabled = !item.isAvailable;
  const hint = disabled ? null : stockHint(item.stockLeft);
  // From the store's own data (the API): today's best sellers, items added lately.
  const badges = disabled ? [] : [item.popularToday && "Mais pedido hoje", item.isNew && "Novo"].filter(Boolean);

  return (
    <motion.button
      type="button"
      layout
      whileTap={disabled ? undefined : { scale: 0.98 }}
      disabled={disabled}
      onClick={() => onSelect(item)}
      aria-label={[
        item.name,
        formatCurrencyBRL(item.price),
        ...badges.map((badge) => String(badge).toLowerCase()),
        disabled ? "esgotado" : hint?.toLowerCase(),
      ]
        .filter(Boolean)
        .join(", ")}
      className={cn(
        "group flex w-full gap-3 rounded-2xl border bg-card p-3 text-left transition-shadow outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        disabled ? "cursor-not-allowed opacity-60" : "hover:shadow-md"
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h3 className="font-semibold leading-snug text-balance">{item.name}</h3>
        {item.description && (
          <p className="line-clamp-2 text-sm text-muted-foreground">{item.description}</p>
        )}
        <div className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 pt-1">
          <span className="font-semibold text-primary">{formatCurrencyBRL(item.price)}</span>
          {item.popularToday && !disabled && (
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
              <LiveFlame /> Mais pedido hoje
            </span>
          )}
          {item.isNew && !disabled && (
            <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-xs font-medium text-success">
              <Sparkles className="size-3" aria-hidden /> Novo
            </span>
          )}
          {disabled && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
              Esgotado
            </span>
          )}
          {hint && (
            <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning">
              {hint}
            </span>
          )}
        </div>
      </div>
      <div className="relative size-24 shrink-0 overflow-hidden rounded-xl bg-muted">
        {item.photoUrl ? (
          <Image
            src={item.photoUrl}
            blurDataURL={item.photoBlur}
            alt=""
            fill
            sizes="96px"
            className={cn(
              "object-cover transition-transform duration-300 group-hover:scale-105",
              disabled && "grayscale"
            )}
          />
        ) : (
          <span className="flex size-full items-center justify-center text-muted-foreground">
            <ImageOff className="size-6 opacity-50" />
          </span>
        )}
        {!disabled && (
          <span
            aria-hidden
            className="absolute right-1.5 bottom-1.5 flex size-7 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md transition-transform group-hover:scale-110"
          >
            <Plus className="size-4" />
          </span>
        )}
      </div>
    </motion.button>
  );
}
