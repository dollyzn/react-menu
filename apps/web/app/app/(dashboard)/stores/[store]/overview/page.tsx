"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ChartNoAxesColumn, RotateCw } from "lucide-react";
import type { DashboardToday } from "@react-menu/contracts";
import { AskPipo } from "@/components/app/assistant/ask-pipo";
import { PageHeader } from "@/components/app/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { formatWhen } from "@/lib/opening-hours";
import { cn } from "@/lib/utils";
import { useGetDashboardTodayQuery } from "@/redux/features/report/reportApi";
import { AttentionCard } from "./components/attention-card";
import { PaceChart, sameDayLastWeek } from "./components/pace-chart";
import { QueueCard } from "./components/queue-card";
import { SalesTiles } from "./components/sales-tiles";
import { TopItemsCard } from "./components/top-items-card";
import { VisitsCard } from "./components/visits-card";

function StoreStatus({ store }: { store: DashboardToday["store"] }) {
  return (
    <Badge variant="outline" className="h-8 gap-2 px-3 text-sm font-normal">
      <span
        aria-hidden
        className={cn("size-2 rounded-full", store.isOpen ? "bg-success" : "bg-muted-foreground")}
      />
      {store.isOpen
        ? `Aberta${store.closesAt ? ` · fecha ${formatWhen(store.closesAt)}` : ""}`
        : `Fechada${store.opensAt ? ` · abre ${formatWhen(store.opensAt)}` : ""}`}
    </Badge>
  );
}

function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy aria-label="Carregando visão geral">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-28 rounded-xl" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-5">
        <Skeleton className="h-80 rounded-xl lg:col-span-3" />
        <Skeleton className="h-80 rounded-xl lg:col-span-2" />
      </div>
    </div>
  );
}

export default function Overview() {
  const { store } = useParams();
  const storeId = store as string;
  const base = `/app/stores/${storeId}`;
  const { data, isError, refetch } = useGetDashboardTodayQuery(storeId, {
    // Orders arrive over realtime; this catches the clock (visits, the hour).
    pollingInterval: 60_000,
    refetchOnMountOrArgChange: true,
  });

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <PageHeader
        title="Visão geral"
        description="Como a loja está hoje, ao vivo."
        actions={
          <>
            {data && <StoreStatus store={data.store} />}
            <Link href={`${base}/reports`} className={buttonVariants({ variant: "outline" })}>
              <ChartNoAxesColumn />
              Relatórios
            </Link>
          </>
        }
      />

      {isError && !data ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>Não foi possível carregar a visão geral</EmptyTitle>
            <EmptyDescription>Confira a conexão e tente de novo.</EmptyDescription>
          </EmptyHeader>
          <Button variant="outline" onClick={() => refetch()}>
            <RotateCw />
            Tentar de novo
          </Button>
        </Empty>
      ) : !data ? (
        <OverviewSkeleton />
      ) : (
        <div className="flex flex-col gap-4">
          <SalesTiles data={data} />
          <div className="grid gap-4 lg:grid-cols-5">
            <div className="min-w-0 lg:col-span-3">
              <PaceChart
                data={data}
                action={
                  <AskPipo
                    about="o ritmo de vendas"
                    questions={[
                      `Como estão as vendas de hoje comparadas ${sameDayLastWeek(data.date).on.replace(/^n([oa]) /, "com $1 ")}?`,
                      "O que está vendendo mais hoje?",
                      "Qual foi o horário mais movimentado hoje?",
                    ]}
                  />
                }
              />
            </div>
            <div className="min-w-0 lg:col-span-2">
              <QueueCard data={data} base={base} />
            </div>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <VisitsCard data={data} />
            <TopItemsCard items={data.topItems} />
            <AttentionCard data={data} base={base} />
          </div>
        </div>
      )}
    </div>
  );
}
