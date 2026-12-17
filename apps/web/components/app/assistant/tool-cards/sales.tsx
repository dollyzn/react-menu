"use client";

import type { AssistantTools, AssistantItemSales, AssistantSalesSummary } from "@react-menu/contracts";
import { Delta } from "@/components/app/stat-tile";
import { RankedList } from "@/components/app/ranked-list";
import { Badge } from "@/components/ui/badge";
import { formatDay, formatWeekday } from "@/lib/report-period";
import { formatCurrencyBRL } from "@/utils/string";
import { Figure, MiniBars, period, ResultCard } from "./result-card";

/** Pipo's cards about sales: a period, an item, today. */

export function SalesCard({ data }: { data: AssistantSalesSummary }) {
  const { summary } = data;
  const daily = data.daily && data.daily.length > 1 && data.daily.some((day) => day.revenue > 0) ? data.daily.map((day) => ({ ...day, label: formatDay(day.date) })) : null;
  const hourly = data.hourly.map((row) => ({ ...row, label: `${row.hour}h` }));
  return (
    <ResultCard title="Vendas" description={`${period(data.period.from, data.period.to)} · comparado a ${period(data.previousPeriod.from, data.previousPeriod.to)}`}>
      <div className="grid grid-cols-3 gap-2">
        <Figure label="Faturamento" value={formatCurrencyBRL(summary.revenue)}>
          <Delta current={summary.revenue} previous={summary.previous.revenue} against="" shortAgainst="" />
        </Figure>
        <Figure label="Pedidos" value={String(summary.orders)}>
          <Delta current={summary.orders} previous={summary.previous.orders} against="" shortAgainst="" />
        </Figure>
        <Figure label="Ticket médio" value={formatCurrencyBRL(summary.averageTicket)} />
      </div>
      {daily ? (
        <MiniBars
          data={daily}
          x="label"
          y="revenue"
          label="Faturamento por dia"
          format={(day) => ({ title: formatWeekday(day.date), value: formatCurrencyBRL(day.revenue) })}
        />
      ) : hourly.length > 1 ? (
        <MiniBars
          data={hourly}
          x="label"
          y="orders"
          label="Pedidos por hora"
          format={(row) => ({ title: `${row.hour}h`, value: `${row.orders} pedidos` })}
        />
      ) : null}
      <RankedList
        label="Mais vendidos"
        limit={5}
        empty="Nenhuma venda no período."
        rows={data.topItems.map((item) => ({
          key: item.name,
          label: item.name,
          amount: item.quantity,
          value: `${item.quantity} un`,
          detail: formatCurrencyBRL(item.revenue),
        }))}
      />
      {/* Conversations saved before discounts were in the summary have none. */}
      {data.discounts && data.discounts.total > 0 && (
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
          <span>
            Descontos em {data.discounts.orders === 1 ? "1 pedido" : `${data.discounts.orders} pedidos`}
            {data.discounts.promotions > 0 && ` · promoções ${formatCurrencyBRL(data.discounts.promotions)}`}
          </span>
          <span className="font-medium text-foreground tabular-nums">−{formatCurrencyBRL(data.discounts.total)}</span>
        </p>
      )}
    </ResultCard>
  );
}

export function ItemSalesCard({ data }: { data: AssistantItemSales }) {
  const daily = data.period.daily.length > 1 && data.period.units > 0 ? data.period.daily.map((day) => ({ ...day, label: formatDay(day.date) })) : null;
  return (
    <ResultCard
      title={data.matches.length === 1 ? data.matches[0] : `Itens com “${data.query}”`}
      description={period(data.period.from, data.period.to)}
    >
      <div className="grid grid-cols-2 gap-2">
        <Figure label="Unidades" value={String(data.period.units)}>
          {data.comparison && (
            <Delta current={data.period.units} previous={data.comparison.units} against="" shortAgainst="" />
          )}
        </Figure>
        <Figure label="Faturamento" value={formatCurrencyBRL(data.period.revenue)}>
          {data.comparison && (
            <Delta current={data.period.revenue} previous={data.comparison.revenue} against="" shortAgainst="" />
          )}
        </Figure>
      </div>
      {data.comparison && (
        <p className="text-xs text-muted-foreground">
          Antes ({period(data.comparison.from, data.comparison.to)}): {data.comparison.units} un ·{" "}
          {formatCurrencyBRL(data.comparison.revenue)}
        </p>
      )}
      {daily && (
        <MiniBars
          data={daily}
          x="label"
          y="units"
          label="Unidades por dia"
          format={(day) => ({ title: formatWeekday(day.date), value: `${day.units} un` })}
        />
      )}
      {data.matches.length > 1 && <p className="text-xs text-muted-foreground">Inclui: {data.matches.join(", ")}</p>}
    </ResultCard>
  );
}

export function TodayCard({ data }: { data: AssistantTools["today_overview"]["output"] }) {
  const queue = data.queue.received + data.queue.preparing + data.queue.ready;
  return (
    <ResultCard title="Hoje até agora" description="Comparado ao mesmo dia da semana passada até este horário">
      <div className="grid grid-cols-3 gap-2">
        <Figure label="Faturamento" value={formatCurrencyBRL(data.sales.revenue)}>
          <Delta current={data.sales.revenue} previous={data.sales.lastWeek.revenue} against="" shortAgainst="" />
        </Figure>
        <Figure label="Pedidos" value={String(data.sales.orders)}>
          <Delta current={data.sales.orders} previous={data.sales.lastWeek.orders} against="" shortAgainst="" />
        </Figure>
        <Figure label="Na fila agora" value={String(queue)}>
          {data.kitchen.averageMinutes !== null && (
            <span className="text-xs text-muted-foreground">cozinha: {data.kitchen.averageMinutes} min</span>
          )}
        </Figure>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Badge variant={data.store.isOpen ? "outline" : "secondary"} className={data.store.isOpen ? "text-success" : undefined}>
          {data.store.isOpen ? "Loja aberta" : "Loja fechada"}
        </Badge>
        {data.lowStock.length > 0 && (
          <Badge variant="secondary" className="bg-warning/10 text-warning">
            {data.lowStock.length} insumos abaixo do mínimo
          </Badge>
        )}
        {data.menu.paused > 0 && <Badge variant="secondary">{data.menu.paused} itens pausados</Badge>}
        {data.menu.soldOut > 0 && <Badge variant="destructive">{data.menu.soldOut} esgotados</Badge>}
      </div>
      {data.topItems.length > 0 && (
        <RankedList
          label="Mais vendidos hoje"
          limit={3}
          empty=""
          rows={data.topItems.map((item) => ({ key: item.name, label: item.name, amount: item.quantity, value: `${item.quantity} un` }))}
        />
      )}
    </ResultCard>
  );
}
