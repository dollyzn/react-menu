import { differenceInCalendarDays, formatDistanceToNowStrict, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";

/** "Hoje", "Ontem", "Esta semana", "Antes": the bell's day groups. */
export function dayGroup(iso: string, now = new Date()) {
  const days = differenceInCalendarDays(now, parseISO(iso));
  if (days <= 0) return "Hoje";
  if (days === 1) return "Ontem";
  return days < 7 ? "Esta semana" : "Antes";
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
