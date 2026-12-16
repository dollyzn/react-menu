import { differenceInCalendarDays, formatDistanceToNowStrict, isToday, isYesterday, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";

/** "Hoje", "Ontem", "Esta semana", "Antes": the bell's day groups. */
export function dayGroup(iso: string, now = new Date()) {
  const date = parseISO(iso);
  if (isToday(date)) return "Hoje";
  if (isYesterday(date)) return "Ontem";
  return differenceInCalendarDays(now, date) < 7 ? "Esta semana" : "Antes";
}

/** "agora", "5 min", "3 h", "2 d" (the list is tight). */
export function shortAgo(iso: string) {
  const date = parseISO(iso);
  if (Date.now() - date.getTime() < 60_000) return "agora";
  return formatDistanceToNowStrict(date, { locale: ptBR })
    .replace(/ minutos?/, " min")
    .replace(/ horas?/, " h")
    .replace(/ dias?/, " d")
    .replace(/ meses?/, " m")
    .replace(/ anos?/, " a");
}
