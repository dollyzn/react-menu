"use client";

import { useParams, usePathname, useSearchParams } from "next/navigation";
import { RotateCw } from "lucide-react";
import { PageHeader } from "@/components/app/layout/page-header";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { businessToday, customPeriod, formatPeriod, lastDays, type ReportPeriod } from "@/lib/report-period";
import { cn } from "@/lib/utils";
import { useGetSalesReportQuery } from "@/redux/features/report/reportApi";
import { ExportMenu } from "./components/export-menu";
import { PeriodFilter } from "./components/period-filter";
import { SalesReport } from "./components/sales-report";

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
          <SalesReport report={data} storeId={storeId} />
        </div>
      )}
    </div>
  );
}
