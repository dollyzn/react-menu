import type { DashboardToday } from "@react-menu/contracts";
import { Delta, StatTile } from "@/components/app/stat-tile";
import { formatCount, plural } from "@/lib/plural";
import { formatCurrencyBRL } from "@/utils/string";
import { sameDayLastWeek } from "./pace-chart";

/** Revenue, orders and average ticket against the same weekday last week, and the kitchen's time. */
export function SalesTiles({ data }: { data: DashboardToday }) {
  const { sales, kitchen } = data;
  const { label } = sameDayLastWeek(data.date);
  const lastWeekTicket = sales.lastWeek.orders ? sales.lastWeek.revenue / sales.lastWeek.orders : 0;
  const against = `vs. ${label} até esta hora`;
  const shortAgainst = `vs. ${label}`;
  const empty = `sem vendas ${sameDayLastWeek(data.date).on}`;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatTile label="Faturamento hoje" value={formatCurrencyBRL(sales.revenue)}>
        <Delta current={sales.revenue} previous={sales.lastWeek.revenue} {...{ against, shortAgainst, empty }} />
      </StatTile>
      <StatTile label="Pedidos hoje" value={formatCount(sales.orders)}>
        <Delta current={sales.orders} previous={sales.lastWeek.orders} {...{ against, shortAgainst, empty }} />
      </StatTile>
      <StatTile label="Ticket médio" value={formatCurrencyBRL(sales.averageTicket)}>
        <Delta current={sales.averageTicket} previous={lastWeekTicket} {...{ against, shortAgainst, empty }} />
      </StatTile>
      <StatTile label="Tempo de preparo" value={kitchen.averageMinutes === null ? "—" : `${kitchen.averageMinutes} min`}>
        <span className="text-xs text-muted-foreground">
          {kitchen.orders
            ? `média de ${plural(kitchen.orders, "pedido pronto", "pedidos prontos")} hoje`
            : "nenhum pedido pronto hoje"}
        </span>
      </StatTile>
    </div>
  );
}
