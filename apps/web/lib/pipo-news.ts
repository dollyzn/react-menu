import type { DashboardToday, PayLaterSummary, SalesReport } from "@react-menu/contracts";
import { formatWhen } from "@/lib/opening-hours";
import { formatCurrencyBRL } from "@/utils/string";

/**
 * What Pipo comes to tell from the header, on his own (managers): a
 * milestone of the day (with confetti) and the morning brief. Pure: the
 * hook (`use-pipo-news`) fetches, remembers what was told and when.
 */

export type Milestone = { key: string; title: string; text: string };

/** Round order counts worth a party (the highest reached is the one told). */
const ORDER_MILESTONES = [1000, 500, 300, 200, 100, 50];

const weekdayLong = (date: string) =>
  new Intl.DateTimeFormat("pt-BR", { weekday: "long", timeZone: "UTC" })
    .format(new Date(`${date}T12:00:00Z`))
    .replace("-feira", "");
/** "no sábado passado" / "na sexta passada" (the weekday of `date`). */
const onLastWeekday = (date: string) => {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  const masculine = day === 0 || day === 6;
  return `${masculine ? "no" : "na"} ${weekdayLong(date)} passad${masculine ? "o" : "a"}`;
};

/** "o sábado anterior" / "a sexta anterior". */
const theWeekdayBefore = (date: string) => {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return `${day === 0 || day === 6 ? "o" : "a"} ${weekdayLong(date)} anterior`;
};

const plural = (value: number, one: string, many: string) =>
  `${value.toLocaleString("pt-BR")} ${value === 1 ? one : many}`;

/**
 * The day's milestones reached so far, the most telling first: today
 * already sold more than the same weekday last week did all day, and a
 * round number of orders.
 */
export function milestonesOf(data: DashboardToday): Milestone[] {
  const reached: Milestone[] = [];
  const lastWeekDay = data.pace.at(-1)?.lastWeek ?? 0;
  if (lastWeekDay > 0 && data.sales.revenue > lastWeekDay) {
    reached.push({
      key: "beat-last-week",
      title: "Hoje já vendeu mais que a semana passada!",
      text: `${formatCurrencyBRL(data.sales.revenue)} até agora, mais do que ${onLastWeekday(data.date)} o dia todo (${formatCurrencyBRL(lastWeekDay)}).`,
    });
  }
  const orders = ORDER_MILESTONES.find((count) => data.sales.orders >= count);
  if (orders) {
    reached.push({
      key: `orders-${orders}`,
      title: `${orders.toLocaleString("pt-BR")} pedidos hoje!`,
      text: "E o dia ainda não acabou. Bom trabalho, equipe!",
    });
  }
  return reached;
}

/** "Bom dia", "Boa tarde" or "Boa noite", by the hour (0–23). */
export const greetingAt = (hour: number) => (hour >= 5 && hour < 12 ? "Bom dia" : hour >= 12 && hour < 18 ? "Boa tarde" : "Boa noite");

const percent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 0 });

/** ", 12% a mais que a sexta anterior" (nothing without sales to compare with). */
function againstWeekBefore(revenue: number, before: { date: string; revenue: number }) {
  if (before.revenue <= 0) return "";
  const change = revenue / before.revenue - 1;
  if (Math.abs(change) < 0.005) return `, o mesmo que ${theWeekdayBefore(before.date)}`;
  return `, ${percent.format(Math.abs(change))} a ${change > 0 ? "mais" : "menos"} que ${theWeekdayBefore(before.date)}`;
}

/**
 * The morning brief, one short line per subject, only the ones with
 * something to say: yesterday's sales against the same weekday the week
 * before, its best seller, stock at the minimum, the open "Pagar depois",
 * and when the store opens if it is closed.
 */
export function briefLines({
  week,
  yesterday,
  pulse,
  payLater,
}: {
  /** Yesterday and the 7 days before it (`daily[0]` is the same weekday a week before). */
  week: SalesReport | undefined;
  /** Yesterday alone (its best seller). */
  yesterday: SalesReport | undefined;
  pulse: DashboardToday | undefined;
  payLater: PayLaterSummary | undefined;
}): string[] {
  const lines: string[] = [];
  const day = week?.daily.at(-1);
  const before = week?.daily[0];
  if (day && before) {
    if (day.orders === 0) {
      lines.push("Ontem a loja não teve vendas.");
    } else {
      lines.push(`Ontem: ${formatCurrencyBRL(day.revenue)} em ${plural(day.orders, "pedido", "pedidos")}${againstWeekBefore(day.revenue, before)}.`);
    }
  }
  const top = yesterday?.items[0];
  if (top) lines.push(`O mais vendido foi ${top.name} (${plural(top.quantity, "unidade", "unidades")}).`);
  const low = pulse?.lowStock ?? [];
  if (low.length > 0) {
    const names = low.slice(0, 2).map((row) => row.name);
    const more = low.length > 2 ? ` e mais ${low.length - 2}` : "";
    lines.push(`${plural(low.length, "ingrediente", "ingredientes")} no estoque mínimo: ${names.join(", ")}${more}.`);
  }
  if (payLater && payLater.count > 0) {
    lines.push(`${formatCurrencyBRL(payLater.total)} a receber de ${plural(payLater.customers, "cliente", "clientes")} no "Pagar depois".`);
  }
  if (pulse && !pulse.store.isOpen && pulse.store.opensAt) lines.push(`A loja abre ${formatWhen(pulse.store.opensAt)}.`);
  return lines;
}

/** What "Conversar sobre isso" asks. */
export const BRIEF_QUESTION = "Me dá um resumo de como foi ontem e do que eu preciso cuidar hoje.";
