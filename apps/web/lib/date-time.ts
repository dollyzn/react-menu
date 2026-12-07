import { BUSINESS_TIMEZONE } from "@/lib/opening-hours";

const DATE_TIME = new Intl.DateTimeFormat("pt-BR", {
  timeZone: BUSINESS_TIMEZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/**
 * "07/12/2026 10:30" in the store's time zone (the tables' "Criado em" /
 * "Atualizado em"): the same on the server and in any browser, so the first
 * render never differs from the server's.
 */
export function formatDateTime(value: string | Date) {
  return DATE_TIME.format(new Date(value)).replace(",", "");
}
