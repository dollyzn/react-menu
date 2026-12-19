import { BUSINESS_TIMEZONE } from "@/lib/opening-hours";

const TIME = new Intl.DateTimeFormat("pt-BR", { timeZone: BUSINESS_TIMEZONE, hour: "2-digit", minute: "2-digit" });
const DAY_KEY = new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TIMEZONE, dateStyle: "short" });
const SHORT_DATE = new Intl.DateTimeFormat("pt-BR", { timeZone: BUSINESS_TIMEZONE, day: "2-digit", month: "2-digit" });
const LONG_DATE = new Intl.DateTimeFormat("pt-BR", {
  timeZone: BUSINESS_TIMEZONE,
  weekday: "long",
  day: "numeric",
  month: "long",
});

/** "14:05" in the store's time zone (the same on the server and in any browser). */
export const timeOf = (iso: string) => TIME.format(new Date(iso));

/** The business day of a moment ("2026-12-11"). */
export const dayOf = (iso: string | number) => DAY_KEY.format(new Date(iso));

const yesterday = (now: number) => dayOf(now - 86_400_000);

/** The inbox's time: "14:05" today, "Ontem", else "09/12". */
export function listTime(iso: string, now: number) {
  const day = dayOf(iso);
  if (day === dayOf(now)) return timeOf(iso);
  if (day === yesterday(now)) return "Ontem";
  return SHORT_DATE.format(new Date(iso));
}

/** "às 14:05" today, "amanhã às 14:05", else "em 21/12 às 14:05" (a moment ahead). */
export function atTime(iso: string, now: number) {
  const day = dayOf(iso);
  if (day === dayOf(now)) return `às ${timeOf(iso)}`;
  if (day === dayOf(now + 86_400_000)) return `amanhã às ${timeOf(iso)}`;
  return `em ${SHORT_DATE.format(new Date(iso))} às ${timeOf(iso)}`;
}

/** The timeline's separators: "Hoje", "Ontem", "quarta-feira, 9 de dezembro". */
export function dayLabel(iso: string, now: number) {
  const day = dayOf(iso);
  if (day === dayOf(now)) return "Hoje";
  if (day === yesterday(now)) return "Ontem";
  return LONG_DATE.format(new Date(iso));
}

/** "5 h 12 min" until a moment, for the 24-hour window. */
export function timeLeft(iso: string, now: number) {
  const minutes = Math.max(0, Math.round((new Date(iso).getTime() - now) / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

/** How long since a moment, short: "agora", "5 min", "2 h", "3 dias" (the customer waiting). */
export function waitingFor(iso: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return "menos de 1 min";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 dia" : `${days} dias`;
}

const MONTH_YEAR = new Intl.DateTimeFormat("pt-BR", { timeZone: BUSINESS_TIMEZONE, month: "long", year: "numeric" });

/** "dezembro de 2026", for "Cliente desde". */
export const monthYearOf = (iso: string) => MONTH_YEAR.format(new Date(iso));
