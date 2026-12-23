"use client";

import { useState } from "react";
import { ChevronRight, MapPin, Navigation } from "lucide-react";
import type { PublicMenu } from "@react-menu/contracts";
import { ResponsiveModal } from "@/components/app/responsive-modal";
import { buttonVariants } from "@/components/ui/button";
import { useHydrated } from "@/hooks/use-hydrated";
import { BUSINESS_TIMEZONE, DAY_NAMES, WEEK_ORDER, formatWhen } from "@/lib/opening-hours";
import { cn } from "@/lib/utils";

type Store = PublicMenu["store"];

/** Today in the store's timezone (0 = Sunday). */
const todayIndex = () =>
  ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
    new Intl.DateTimeFormat("en-US", { timeZone: BUSINESS_TIMEZONE, weekday: "short" }).format(new Date())
  );

/** "Aberto agora" / "Fecha às 18:00", or "Fechado" / "Abre amanhã às 11:00". */
function statusOf(store: Store) {
  if (store.isOpen) return { title: "Aberto agora", detail: store.closesAt ? `Fecha ${formatWhen(store.closesAt)}` : null };
  return { title: "Fechado", detail: store.opensAt ? `Abre ${formatWhen(store.opensAt)}` : null };
}

/** The green (or grey) dot of the status; it pulses while open. */
function StatusDot({ open }: { open: boolean }) {
  return (
    <span className="relative flex size-2.5 shrink-0" aria-hidden>
      {open && <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />}
      <span className={cn("relative inline-flex size-2.5 rounded-full", open ? "bg-success" : "bg-muted-foreground")} />
    </span>
  );
}

/** The status as two lines; relative times ("amanhã") can differ between server and browser clocks. */
function StatusText({ store, size = "sm" }: { store: Store; size?: "sm" | "lg" }) {
  const status = statusOf(store);
  return (
    <span className="flex min-w-0 flex-col text-left">
      <span
        className={cn(
          "leading-tight font-semibold",
          size === "lg" ? "text-base" : "text-sm",
          store.isOpen ? "text-success" : "text-foreground"
        )}
      >
        {status.title}
      </span>
      {status.detail && (
        <span suppressHydrationWarning className={cn("text-muted-foreground", size === "lg" ? "text-sm" : "text-xs")}>
          {status.detail}
        </span>
      )}
    </span>
  );
}

const TILE = "flex min-w-0 items-center gap-2.5 rounded-xl px-3 py-2.5";

/**
 * The store's status in the hero. On a schedule it is the button to the
 * week (today highlighted), with the status on top and the way there.
 */
export function StoreHours({ store }: { store: Store }) {
  const [open, setOpen] = useState(false);
  const hydrated = useHydrated();
  const hours = store.openingHours;
  const tone = store.isOpen ? "bg-success/10" : "bg-muted/60";

  if (!hours) {
    return (
      <div className={cn(TILE, tone)}>
        <StatusDot open={store.isOpen} />
        <StatusText store={store} />
      </div>
    );
  }

  const today = hydrated ? todayIndex() : -1;
  const directions = store.address
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(store.address)}`
    : null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          TILE,
          tone,
          "group text-left transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        )}
      >
        <StatusDot open={store.isOpen} />
        <StatusText store={store} />
        <span className="sr-only">: ver horários</span>
        <ChevronRight
          className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
          aria-hidden
        />
      </button>
      <ResponsiveModal open={open} onOpenChange={setOpen} title="Horário de funcionamento" className="sm:max-w-sm">
        <div className="flex flex-col gap-4 p-4 pt-0 sm:pt-4">
          <div className={cn("flex items-center gap-3 rounded-xl px-4 py-3", tone)}>
            <StatusDot open={store.isOpen} />
            <StatusText store={store} size="lg" />
          </div>

          <ul aria-label="Horários da semana" className="flex flex-col">
            {WEEK_ORDER.map((day) => {
              const intervals = hours
                .filter((interval) => interval.day === day)
                .toSorted((a, b) => a.opens.localeCompare(b.opens));
              const isToday = day === today;
              return (
                <li
                  key={day}
                  aria-current={isToday ? "date" : undefined}
                  className={cn(
                    "flex items-start justify-between gap-3 rounded-lg px-3 py-2 text-sm",
                    isToday && "bg-primary/10 font-semibold"
                  )}
                >
                  <span className="flex items-center gap-2">
                    {DAY_NAMES[day]}
                    {isToday && (
                      <span className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground uppercase">
                        Hoje
                      </span>
                    )}
                  </span>
                  {intervals.length ? (
                    <span className="flex flex-col items-end tabular-nums">
                      {intervals.map((interval) => (
                        <span key={interval.opens}>
                          {interval.opens === "00:00" && interval.closes === "23:59"
                            ? "24 horas"
                            : `${interval.opens} – ${interval.closes}`}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="font-normal text-muted-foreground">Fechado</span>
                  )}
                </li>
              );
            })}
          </ul>

          {store.address && (
            <div className="flex items-center gap-3 border-t pt-4">
              <MapPin className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 text-sm">
                <span className="block text-xs text-muted-foreground">Retirada no balcão</span>
                {store.address}
              </span>
              {directions && (
                <a
                  href={directions}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  <Navigation aria-hidden />
                  Como chegar
                </a>
              )}
            </div>
          )}
        </div>
      </ResponsiveModal>
    </>
  );
}
