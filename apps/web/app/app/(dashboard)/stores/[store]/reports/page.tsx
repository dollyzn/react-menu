"use client";

import { useParams, usePathname, useSearchParams } from "next/navigation";
import { ChartNoAxesColumn, Download, RotateCw } from "lucide-react";
import type { SalesReport } from "@react-menu/contracts";
import { PageHeader } from "@/components/app/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AskPipo } from "@/components/app/assistant/ask-pipo";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { downloadCsv } from "@/lib/csv";
import { businessToday, customPeriod, formatPeriod, formatWeekday, lastDays, type ReportPeriod } from "@/lib/report-period";
import { cn } from "@/lib/utils";
import { IngredientBadge } from "@/components/app/ingredient-badge";
import { useGetSalesReportQuery } from "@/redux/features/report/reportApi";
import { formatQuantity } from "@/utils/units";
import { formatCurrencyBRL } from "@/utils/string";
import { CHECKOUT_METHODS } from "@/lib/payment-methods";
import { PeriodFilter } from "./components/period-filter";
import { RankedList, type RankedRow } from "@/components/app/ranked-list";
import { DiscountsCard } from "./components/discounts-card";
import { DailyRevenueChart, HourlyOrdersChart } from "./components/sales-charts";
import { StatTiles } from "./components/stat-tiles";
import { COUNTER_METHODS } from "@/components/app/payments/counter-methods";

const share = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 0 });
const orderCount = (value: number) => (value === 1 ? "1 pedido" : `${value} pedidos`);

const PAYMENT_LABELS: Record<SalesReport["payments"][number]["method"], string> = {
  pix: `${CHECKOUT_METHODS.pix.label} online`,
  card: `${CHECKOUT_METHODS.card.label} online`,
  point: "Maquininha",
  counter: "No balcão",
  mercado_pago: "Mercado Pago",
};
/** Counter sales by how the cashier recorded them; older ones (not recorded) stay "No balcão", open ones are "A receber". */
const paymentLabel = (row: SalesReport["payments"][number]) =>
  !row.paid
    ? "A receber no balcão"
    : row.method === "counter" && row.counterMethod
      ? `${COUNTER_METHODS[row.counterMethod].label} no balcão`
      : PAYMENT_LABELS[row.method];
const CHANNEL_LABELS: Record<SalesReport["channels"][number]["channel"], string> = {
  online: "Cardápio online",
  pos: "Balcão (PDV)",
  partner: "Parceiros",
};

/** Period from the URL (`?de=…&ate=…`), the last 30 days by default. */
function usePeriod() {
  const params = useSearchParams();
  const pathname = usePathname();
  const today = businessToday();
  const period = customPeriod(params.get("de"), params.get("ate")) ?? lastDays(30, today);
  return {
    today,
    period,
    // null state: Next syncs useSearchParams only for app-made history entries.
    choose: ({ from, to }: ReportPeriod) =>
      window.history.replaceState(null, "", `${pathname}?${new URLSearchParams({ de: from, ate: to })}`),
  };
}

function ExportMenu({ report }: { report: SalesReport | undefined }) {
  const suffix = report ? `${report.period.from}-a-${report.period.to}` : "";
  const exports = report
    ? [
        {
          label: "Vendas por dia",
          run: () =>
            downloadCsv(
              `vendas-por-dia-${suffix}.csv`,
              ["Data", "Pedidos", "Faturamento (R$)"],
              report.daily.map((day) => [day.date, day.orders, day.revenue])
            ),
        },
        {
          label: "Itens vendidos",
          run: () =>
            downloadCsv(
              `itens-vendidos-${suffix}.csv`,
              ["Item", "Quantidade", "Faturamento (R$)"],
              report.items.map((item) => [item.name, item.quantity, item.revenue])
            ),
        },
        {
          label: "Adicionais e escolhas",
          run: () =>
            downloadCsv(
              `adicionais-${suffix}.csv`,
              ["Adicional", "Quantidade", "Faturamento (R$)"],
              report.addons.map((addon) => [addon.name, addon.quantity, addon.revenue])
            ),
        },
        {
          label: "Consumo de estoque",
          run: () =>
            downloadCsv(
              `consumo-de-estoque-${suffix}.csv`,
              ["Ingrediente", "Consumido", "Unidade"],
              report.stock.map((row) => [row.name, row.consumed, row.unit])
            ),
        },
      ]
    : [];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" disabled={!report} />}>
        <Download />
        Exportar CSV
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {exports.map((item) => (
          <DropdownMenuItem key={item.label} onClick={item.run}>
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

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

function ReportSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy aria-label="Carregando relatório">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-32 rounded-xl" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-5">
        <Skeleton className="h-80 rounded-xl lg:col-span-3" />
        <Skeleton className="h-80 rounded-xl lg:col-span-2" />
      </div>
    </div>
  );
}

/**
 * "Perguntar ao Pipo" on each chart and list: questions about what it
 * shows, with the period written out (the answer is about the same days).
 */
function questionsFor(report: SalesReport) {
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

function Report({ report, storeId }: { report: SalesReport; storeId: string }) {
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
    [...rows]
      .sort((a, b) => b.revenue - a.revenue)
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

export default function ReportsPage() {
  const { store } = useParams();
  const storeId = store as string;
  const { today, period, choose } = usePeriod();
  const { data, isLoading, isFetching, isError, refetch } = useGetSalesReportQuery(
    { storeId, ...period },
    { refetchOnMountOrArgChange: 30 }
  );
  // RTK Query keeps the last period's report in `data` after the new one
  // fails too: only the period asked for counts as the report.
  const current = data && data.period.from === period.from && data.period.to === period.to ? data : undefined;
  // A previous period's report stays on screen (dimmed) while the new one loads.
  const stale = isFetching && !!data && !current;

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <PageHeader
        title="Relatórios"
        description="Vendas, mais vendidos, pagamentos, descontos e consumo de estoque."
        actions={<ExportMenu report={current} />}
      />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <PeriodFilter period={period} today={today} onChange={choose} />
        {current && (
          <p className="text-sm text-muted-foreground">comparado com {formatPeriod(current.previousPeriod)}</p>
        )}
      </div>

      {isError && !current ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>Não foi possível carregar o relatório</EmptyTitle>
            <EmptyDescription>Confira a conexão e tente de novo.</EmptyDescription>
          </EmptyHeader>
          <Button variant="outline" onClick={() => refetch()}>
            <RotateCw />
            Tentar de novo
          </Button>
        </Empty>
      ) : !data || isLoading ? (
        <ReportSkeleton />
      ) : (
        <div className={cn("transition-opacity", stale && "pointer-events-none opacity-60")} aria-busy={stale}>
          <Report report={data} storeId={storeId} />
        </div>
      )}
    </div>
  );
}
