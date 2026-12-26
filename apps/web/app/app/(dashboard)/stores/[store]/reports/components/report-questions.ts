import type { SalesReport } from "@react-menu/contracts";
import { formatPeriod, formatWeekday } from "@/lib/report-period";

/**
 * "Perguntar ao Pipo" on each chart and list: questions about what it
 * shows, with the period written out (the answer is about the same days).
 */
export function questionsFor(report: SalesReport) {
  const period = report.period.from === report.period.to ? `em ${formatPeriod(report.period)}` : `no período de ${formatPeriod(report.period)}`;
  const asked = (questions: (string | null | undefined | false)[]) => questions.filter((question): question is string => !!question);
  const best = report.daily.reduce<SalesReport["daily"][number] | null>((top, day) => (day.revenue > (top?.revenue ?? 0) ? day : top), null);
  const peak = report.hourly.reduce<SalesReport["hourly"][number] | null>((top, hour) => (hour.orders > (top?.orders ?? 0) ? hour : top), null);
  return {
    daily: asked([
      best && `Por que ${formatWeekday(best.date)} foi o melhor dia ${period}?`,
      `Como as vendas ${period} se comparam com o período anterior?`,
      `Quais dias da semana venderam mais ${period}?`,
    ]),
    hourly: asked([
      `Em que horários vale reforçar a equipe, pelos pedidos ${period}?`,
      peak && `O que mais sai entre ${peak.hour}h e ${peak.hour + 1}h ${period}?`,
    ]),
    items: asked([
      `Quais itens venderam menos ${period}, e o que eu faço com eles?`,
      report.items[0] && `Como foram as vendas de ${report.items[0].name} ${period}?`,
      `Quais itens cresceram ${period}, em relação ao período anterior?`,
    ]),
    stock: [
      "O que vai acabar no estoque nos próximos dias?",
      `Quais ingredientes mais gastei ${period}?`,
    ],
    discounts: asked([
      report.discounts.total > 0 && `Quanto dei de desconto ${period}, e em quê?`,
      report.discounts.byCoupon[0] && `O cupom ${report.discounts.byCoupon[0].code} trouxe mais vendas ${period}?`,
      "Quais promoções e cupons estão ativos agora?",
      report.hourly.length > 0 && `Que promoção ajudaria nos horários mais fracos ${period}?`,
    ]),
  };
}
