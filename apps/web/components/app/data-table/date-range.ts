import { format, isEqual, isSameDay } from "date-fns";
import { ptBR } from "date-fns/locale";
import type { DateRange } from "react-day-picker";

/**
 * A range is a preset when the days match: the one read back from the URL is
 * at midnight, the preset's ends at the end of the day.
 */
export function samePeriod(range: DateRange | undefined, from: Date, to: Date) {
  return Boolean(range?.from && range.to && isSameDay(range.from, from) && isSameDay(range.to, to));
}

/** "8 – 14 de nov." / "8 de nov." / "A partir de 8 de nov.": the footer's summary. */
export function rangeSummary(range: DateRange) {
  const day = (date: Date) => format(date, "d 'de' MMM", { locale: ptBR });
  if (range.from && range.to) {
    if (isEqual(range.from, range.to)) return day(range.from);
    return range.from.getMonth() === range.to.getMonth() && range.from.getFullYear() === range.to.getFullYear()
      ? `${format(range.from, "d")} – ${day(range.to)}`
      : `${day(range.from)} – ${day(range.to)}`;
  }
  if (range.from) return `A partir de ${day(range.from)}`;
  if (range.to) return `Até ${day(range.to)}`;
  return null;
}
