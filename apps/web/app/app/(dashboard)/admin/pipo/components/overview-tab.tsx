"use client";

import { useState } from "react";
import { Boxes, Gauge, GitCommitHorizontal, Inbox, LayoutPanelLeft, Wrench } from "lucide-react";
import type { AssistantEffort, AssistantRatingGroup } from "@react-menu/contracts";
import { PeriodToggle, QualityTiles, RatingSplit, ReasonsList, type PeriodDays } from "@/components/app/assistant/pipo-insights";
import { ProviderLogo } from "@/components/app/assistant/provider-logo";
import { StatTile, percent } from "@/components/app/stat-tile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { usefulRate } from "@/lib/assistant-feedback";
import { cn } from "@/lib/utils";
import { useGetAssistantAdminOverviewQuery } from "@/redux/features/admin/adminAssistantApi";
import { EFFORT_LABEL, modelParts, toolLabel, worstFirst } from "../labels";
import { DailyRatingsChart } from "./admin-charts";

/** A group's rows: what it is, 👍 against 👎, and the useful share. */
function Breakdown({
  title,
  description,
  icon: Icon,
  groups,
  label,
  highlight,
}: {
  title: string;
  description: string;
  icon: typeof Boxes;
  groups: AssistantRatingGroup[];
  label: (key: string) => React.ReactNode;
  /** The group answering now (the current prompt version). */
  highlight?: string;
}) {
  const rows = worstFirst(groups).slice(0, 8);
  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Icon className="size-4 text-muted-foreground" aria-hidden /> {title}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">Sem avaliações no período.</p>
        ) : (
          <ul className="grid gap-3.5">
            {rows.map((group) => {
              const rate = usefulRate(group);
              return (
                <li key={group.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
                  <span className="flex min-w-0 items-center gap-1.5 truncate text-sm font-medium">
                    {label(group.key)}
                    {highlight === group.key && <Badge variant="secondary">atual</Badge>}
                  </span>
                  <span
                    className={cn(
                      "text-sm font-semibold tabular-nums",
                      rate !== null && rate < 0.6 ? "text-destructive" : rate !== null && rate >= 0.85 ? "text-success" : ""
                    )}
                  >
                    {rate === null ? "—" : percent.format(rate)}
                  </span>
                  <RatingSplit count={group} className="col-span-2" />
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function ModelName({ id }: { id: string }) {
  const { provider, model } = modelParts(id);
  return (
    <>
      {provider && <ProviderLogo provider={provider} className="size-4 shrink-0" />}
      <span className="truncate">{model}</span>
    </>
  );
}

/** Numbers of every store: how useful, the trend, and where it fails (model, tool, screen, prompt). */
export function OverviewTab({ onReview }: { onReview: () => void }) {
  const [days, setDays] = useState<PeriodDays>(30);
  const { data, isLoading, isError } = useGetAssistantAdminOverviewQuery(days);

  if (isLoading) {
    return (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-28 rounded-xl" />
        ))}
        <Skeleton className="h-72 rounded-xl sm:col-span-2 lg:col-span-4" />
      </div>
    );
  }
  if (isError || !data) return <p className="text-sm text-muted-foreground">Não foi possível carregar os números.</p>;

  return (
    <div className="flex flex-col gap-4">
      <QualityTiles
        current={data.current}
        previous={data.previous}
        answers={data.answers}
        extra={
          <StatTile label="Para revisar" value={String(data.pending)} className={cn(data.pending > 0 && "ring-warning/40")}>
            <Button variant="link" size="sm" className="h-auto self-start p-0 text-xs" onClick={onReview}>
              <Inbox /> Abrir as avaliações
            </Button>
          </StatTile>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>Avaliações por dia</CardTitle>
          <CardDescription>Todas as lojas. Uma queda logo depois de uma versão nova das instruções é o primeiro sinal.</CardDescription>
          <CardAction>
            <PeriodToggle value={days} onChange={setDays} />
          </CardAction>
        </CardHeader>
        <CardContent className="px-2 sm:px-6">
          <DailyRatingsChart daily={data.daily} />
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Breakdown
          title="Versão das instruções"
          description="Cada mudança no prompt do Pipo ganha uma versão."
          icon={GitCommitHorizontal}
          groups={data.byPromptVersion}
          highlight={data.promptVersion}
          label={(key) => <code className="font-mono text-xs">{key}</code>}
        />
        <Breakdown
          title="Modelo"
          description="Quem respondeu."
          icon={Boxes}
          groups={data.byModel}
          label={(key) => <ModelName id={key} />}
        />
        <Breakdown
          title="Modo"
          description="Rápido ou detalhado (pensa mais)."
          icon={Gauge}
          groups={data.byEffort}
          label={(key) => EFFORT_LABEL[key as AssistantEffort] ?? key}
        />
        <Breakdown
          title="Ferramenta"
          description="As consultas e alterações da resposta."
          icon={Wrench}
          groups={data.byTool}
          label={(key) => <span className="truncate">{toolLabel(key)}</span>}
        />
        <Breakdown
          title="Tela"
          description="Onde a pessoa estava ao perguntar."
          icon={LayoutPanelLeft}
          groups={data.byPage}
          label={(key) => <span className="truncate">{key}</span>}
        />
        <Card className="gap-4">
          <CardHeader>
            <CardTitle className="text-base">Por que não ajudou</CardTitle>
            <CardDescription>Os motivos marcados quando a resposta não ajudou.</CardDescription>
          </CardHeader>
          <CardContent>
            <ReasonsList reasons={data.reasons} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
