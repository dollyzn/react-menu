"use client";

import { useState } from "react";
import { Store } from "lucide-react";
import { PeopleUsage, PeriodToggle, type PeriodDays } from "@/components/app/assistant/pipo-insights";
import { RankedList } from "@/components/app/ranked-list";
import { StatTile } from "@/components/app/stat-tile";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatTokens, formatUsd } from "@/lib/assistant-feedback";
import { useGetAssistantAdminUsageQuery } from "@/redux/features/admin/adminAssistantApi";
import { DailyUsageChart } from "./admin-charts";

/** Usage of every store: questions, tokens and cost; the stores and the people who use Pipo the most. */
export function UsageTab() {
  const [days, setDays] = useState<PeriodDays>(30);
  const { data, isLoading, isError } = useGetAssistantAdminUsageQuery(days);

  if (isLoading) {
    return (
      <div className="grid gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-28 rounded-xl" />
        ))}
        <Skeleton className="h-72 rounded-xl sm:col-span-3" />
      </div>
    );
  }
  if (isError || !data) return <p className="text-sm text-muted-foreground">Não foi possível carregar o uso.</p>;

  const tokens = data.total.tokens.input + data.total.tokens.output;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile label="Perguntas" value={data.total.questions.toLocaleString("pt-BR")}>
          <span className="text-xs text-muted-foreground">{data.total.requests.toLocaleString("pt-BR")} chamadas ao modelo</span>
        </StatTile>
        <StatTile label="Tokens" value={formatTokens(tokens)}>
          <span className="text-xs text-muted-foreground">
            {formatTokens(data.total.tokens.cachedInput)} do cache · {formatTokens(data.total.tokens.reasoning)} pensando
          </span>
        </StatTile>
        <StatTile label="Custo estimado" value={formatUsd(data.total.cost)}>
          <span className="text-xs text-muted-foreground">
            {data.total.partial ? "Falta o preço de algum modelo" : "Pelos preços de cada loja"}
          </span>
        </StatTile>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Perguntas por dia</CardTitle>
          <CardDescription>Todas as lojas; o custo do dia aparece ao passar o mouse.</CardDescription>
          <CardAction>
            <PeriodToggle value={days} onChange={setDays} />
          </CardAction>
        </CardHeader>
        <CardContent className="px-2 sm:px-6">
          <DailyUsageChart daily={data.daily} />
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Lojas</CardTitle>
            <CardDescription>Quem mais pergunta, com o custo estimado.</CardDescription>
          </CardHeader>
          <CardContent>
            <RankedList
              label="Lojas que mais usam o Pipo"
              empty="Nenhuma loja usou o Pipo no período."
              rows={data.stores.map((entry) => ({
                key: entry.store.id,
                label: (
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <Store className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate">{entry.store.name}</span>
                  </span>
                ),
                amount: entry.questions,
                value: `${entry.questions} ${entry.questions === 1 ? "pergunta" : "perguntas"}`,
                detail: `${entry.people} ${entry.people === 1 ? "pessoa" : "pessoas"} · ${formatUsd(entry.cost)}`,
              }))}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Quem mais usa</CardTitle>
            <CardDescription>As 25 pessoas que mais perguntaram, em qualquer loja.</CardDescription>
          </CardHeader>
          <CardContent>
            <PeopleUsage
              people={data.people}
              detail={(person) => (person.stores.length ? ` · ${person.stores.map((store) => store.name).join(", ")}` : null)}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
