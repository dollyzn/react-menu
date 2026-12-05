"use client";

import { useState } from "react";
import { ShieldCheck, ThumbsUp } from "lucide-react";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PeopleUsage, PeriodToggle, QualityTiles, ReasonsList, type PeriodDays } from "@/components/app/assistant/pipo-insights";
import { FEEDBACK_RETENTION_DAYS } from "@/lib/assistant-feedback";
import { useGetAssistantInsightsQuery } from "@/redux/features/assistant/assistantApi";

/**
 * Managers: how useful Pipo was in the store (the 👍/👎 the team gave, as
 * totals: never the answers) and who uses it the most, with what it cost.
 */
export function AssistantInsightsCard({ storeId }: { storeId: string }) {
  const [days, setDays] = useState<PeriodDays>(30);
  const { data, isLoading, isError } = useGetAssistantInsightsQuery({ storeId, days });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ThumbsUp className="size-5 text-primary" /> Pipo na loja
        </CardTitle>
        <CardDescription>O que a equipe achou das respostas e quem mais conversa com o Pipo.</CardDescription>
        <CardAction>
          <PeriodToggle value={days} onChange={setDays} />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {isLoading ? (
          <div className="grid gap-3 sm:grid-cols-3">
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-28 rounded-xl" />
            ))}
          </div>
        ) : isError || !data ? (
          <p className="text-sm text-muted-foreground">Não foi possível carregar os números do Pipo.</p>
        ) : (
          <>
            <QualityTiles current={data.current} previous={data.previous} answers={data.answers} />
            <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <section className="flex flex-col gap-3">
                <h3 className="text-sm font-semibold">Por que não ajudou</h3>
                <ReasonsList reasons={data.reasons} />
              </section>
              <section className="flex flex-col gap-3">
                <h3 className="text-sm font-semibold">Quem mais usa</h3>
                <PeopleUsage people={data.people} />
              </section>
            </div>
            <p className="flex gap-2 rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                Aqui só aparecem os totais. As respostas avaliadas ficam com a equipe do React Menu por {FEEDBACK_RETENTION_DAYS} dias para
                melhorar o Pipo; quem apaga a conversa apaga também a resposta guardada.
              </span>
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
