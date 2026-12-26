"use client";

import { ChartNoAxesColumn } from "lucide-react";
import type { SalesReport as Report } from "@react-menu/contracts";
import { AskPipo } from "@/components/app/assistant/ask-pipo";
import { IngredientBadge } from "@/components/app/ingredient-badge";
import { COUNTER_METHODS } from "@/components/app/payments/counter-methods";
import { RankedList, type RankedRow } from "@/components/app/ranked-list";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { CHECKOUT_METHODS } from "@/lib/payment-methods";
import { cn } from "@/lib/utils";
import { formatQuantity } from "@/utils/units";
import { formatCurrencyBRL } from "@/utils/string";
import { DiscountsCard } from "./discounts-card";
import { questionsFor } from "./report-questions";
import { DailyRevenueChart, HourlyOrdersChart } from "./sales-charts";
import { StatTiles } from "./stat-tiles";

const share = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 0 });
const orderCount = (value: number) => (value === 1 ? "1 pedido" : `${value} pedidos`);

const PAYMENT_LABELS: Record<Report["payments"][number]["method"], string> = {
  pix: `${CHECKOUT_METHODS.pix.label} online`,
  card: `${CHECKOUT_METHODS.card.label} online`,
  point: "Maquininha",
  counter: "No balcão",
  mercado_pago: "Mercado Pago",
};
/** Counter sales by how the cashier recorded them; older ones (not recorded) stay "No balcão", open ones are "A receber". */
const paymentLabel = (row: Report["payments"][number]) =>
  !row.paid
    ? "A receber no balcão"
    : row.method === "counter" && row.counterMethod
      ? `${COUNTER_METHODS[row.counterMethod].label} no balcão`
      : PAYMENT_LABELS[row.method];
const CHANNEL_LABELS: Record<Report["channels"][number]["channel"], string> = {
  online: "Cardápio online",
  pos: "Balcão (PDV)",
  partner: "Parceiros",
};

function Section({
  title,
  description,
  children,
  className,
  action,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
  action?: React.ReactNode;
}) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/** The report of a period: the numbers on top, then the charts and the lists. */
export function SalesReport({ report, storeId }: { report: Report; storeId: string }) {
  const { summary } = report;
  const singleDay = report.period.days === 1;
  const ask = questionsFor(report);

  if (summary.orders === 0) {
    return (
      <div className="flex flex-col gap-4">
        <StatTiles report={report} />
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ChartNoAxesColumn />
            </EmptyMedia>
            <EmptyTitle>Nenhuma venda neste período</EmptyTitle>
            <EmptyDescription>
              Os gráficos aparecem quando houver pedidos pagos ou feitos no balcão. Escolha outro período acima.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    );
  }

  const items: RankedRow[] = report.items.map((item) => ({
    key: item.name,
    label: item.name,
    amount: item.quantity,
    value: `${item.quantity.toLocaleString("pt-BR")} un`,
    detail: formatCurrencyBRL(item.revenue),
  }));
  const addons: RankedRow[] = report.addons.map((addon) => ({
    key: addon.name,
    label: addon.name,
    amount: addon.quantity,
    value: `${addon.quantity.toLocaleString("pt-BR")}×`,
    detail: addon.revenue > 0 ? formatCurrencyBRL(addon.revenue) : "incluso",
  }));
  const mix = <T,>(rows: (T & { orders: number; revenue: number })[], label: (row: T) => string) =>
    rows
      .toSorted((a, b) => b.revenue - a.revenue)
      .map((row) => ({
        key: label(row),
        label: label(row),
        amount: row.revenue,
        value: share.format(summary.revenue ? row.revenue / summary.revenue : 0),
        detail: `${formatCurrencyBRL(row.revenue)} · ${orderCount(row.orders)}`,
      }));
  const stock: RankedRow[] = report.stock.map((row) => ({
    key: row.ingredientId,
    label: (
      <span className="inline-flex items-center gap-2 align-middle">
        <IngredientBadge badge={row.badge} size="xs" />
        {row.name}
      </span>
    ),
    amount: row.consumed,
    value: formatQuantity(row.consumed, row.unit),
  }));

  return (
    <div className="flex flex-col gap-4">
      <StatTiles report={report} />

      <div className="grid gap-4 lg:grid-cols-5">
        {!singleDay && (
          <div className="min-w-0 lg:col-span-3">
            <DailyRevenueChart daily={report.daily} action={<AskPipo about="o faturamento por dia" questions={ask.daily} />} />
          </div>
        )}
        <div className={cn("min-w-0", singleDay ? "lg:col-span-5" : "lg:col-span-2")}>
          <HourlyOrdersChart hourly={report.hourly} action={<AskPipo about="os pedidos por horário" questions={ask.hourly} />} />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section
          title="Mais vendidos"
          description="Unidades vendidas e o que renderam"
          action={<AskPipo about="os mais vendidos" questions={ask.items} />}
        >
          <RankedList rows={items} label="Itens mais vendidos" empty="Nenhum item vendido." />
        </Section>
        <Section title="Adicionais e escolhas" description="Os mais pedidos junto com os itens">
          <RankedList rows={addons} label="Adicionais mais pedidos" empty="Nenhum adicional pedido." />
        </Section>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="Formas de pagamento" description="Parte do faturamento">
          <RankedList
            rows={mix(report.payments, paymentLabel)}
            label="Faturamento por forma de pagamento"
            empty="Sem pagamentos."
          />
        </Section>
        <Section title="Canais de venda" description="Cardápio online × balcão">
          <RankedList
            rows={mix(report.channels, (row) => CHANNEL_LABELS[row.channel])}
            label="Faturamento por canal"
            empty="Sem vendas."
          />
        </Section>
        <Section
          title="Consumo de estoque"
          description="O que as vendas gastaram (descontados os cancelamentos)"
          action={<AskPipo about="o consumo de estoque" questions={ask.stock} />}
        >
          <RankedList
            rows={stock}
            bars={false}
            label="Consumo de ingredientes"
            empty="Nenhum ingrediente com receita foi consumido."
          />
        </Section>
      </div>

      <DiscountsCard
        storeId={storeId}
        discounts={report.discounts}
        ask={<AskPipo about="os descontos" questions={ask.discounts} managers />}
      />
    </div>
  );
}
