import { BadgePercent } from "lucide-react";
import type { PublicMenuItem } from "@react-menu/contracts";
import { BUSINESS_TIMEZONE } from "@/lib/opening-hours";
import { cn } from "@/lib/utils";
import { formatCurrencyBRL } from "@/utils/string";

const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" });
const TIME = new Intl.DateTimeFormat("pt-BR", { timeZone: BUSINESS_TIMEZONE, hour: "2-digit", minute: "2-digit" });
const SHORT_DATE = new Intl.DateTimeFormat("pt-BR", { timeZone: BUSINESS_TIMEZONE, day: "2-digit", month: "2-digit" });

/**
 * When a promotion stops, for the customer: "até 14:00" today, "só hoje"
 * (its last day), "até 24/12". Null when it has no end.
 */
export function promoEndsLabel(endsAt: string | null, now = new Date()) {
  if (!endsAt) return null;
  const end = new Date(endsAt);
  const time = TIME.format(end);
  // Midnight: the end of its last day (the day before).
  const lastDay = time === "00:00" ? new Date(end.getTime() - 60_000) : end;
  if (time === "00:00") return DAY.format(lastDay) === DAY.format(now) ? "só hoje" : `até ${SHORT_DATE.format(lastDay)}`;
  // Within a day it is an hour, also past midnight (22:00–02:00 at 23:00: "até 02:00").
  return end.getTime() - now.getTime() < 24 * 60 * 60 * 1000 ? `até ${time}` : `até ${SHORT_DATE.format(end)}`;
}

/**
 * The promotion an item shows: its price promotion, else the first "Leve N,
 * pague M" on it (worked out on the whole bag). Null: none.
 */
export const itemPromotion = (item: Pick<PublicMenuItem, "promotion" | "bundles">) =>
  item.promotion ?? item.bundles?.[0] ?? null;

/** The promotion's chip: "-20% · até 14:00", "Leve 3, pague 2". */
export function PromoBadge({
  promotion,
  className,
}: {
  promotion: NonNullable<PublicMenuItem["promotion"]>;
  className?: string;
}) {
  const ends = promoEndsLabel(promotion.endsAt);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive",
        className
      )}
      title={promotion.name}
    >
      <BadgePercent className="size-3" aria-hidden />
      {promotion.label}
      {/* The time of day differs between the server's render and a late hydration only at midnight. */}
      {ends && (
        <span className="font-medium" suppressHydrationWarning>
          · {ends}
        </span>
      )}
    </span>
  );
}

/** The price now and, on promotion, the old one struck through. */
export function PromoPrice({
  price,
  listPrice,
  className,
  priceClassName = "font-semibold text-primary",
}: {
  price: number;
  listPrice: number | null;
  className?: string;
  priceClassName?: string;
}) {
  return (
    <span className={cn("inline-flex items-baseline gap-1.5", className)}>
      <span className={cn(priceClassName, "tabular-nums")}>{formatCurrencyBRL(price)}</span>
      {listPrice !== null && listPrice > price && (
        <s className="text-xs text-muted-foreground tabular-nums">
          <span className="sr-only">de </span>
          {formatCurrencyBRL(listPrice)}
        </s>
      )}
    </span>
  );
}
