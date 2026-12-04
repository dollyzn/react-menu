"use client";

import { ArrowDownRight, ArrowUpRight, Minus, ThumbsDown, ThumbsUp, UserX } from "lucide-react";
import type { AssistantPersonUsage, AssistantRatingCount, AssistantReasonCount } from "@react-menu/contracts";
import { UserAvatar } from "@/components/app/photo-avatar";
import { RankedList } from "@/components/app/ranked-list";
import { StatTile, percent } from "@/components/app/stat-tile";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { FEEDBACK_REASONS, formatTokens, formatUsd, ratedShare, usefulChange, usefulRate } from "@/lib/assistant-feedback";
import { timeAgo } from "@/lib/relative-time";
import { cn } from "@/lib/utils";

/**
 * Pieces of Pipo's numbers, shared by the store's Assistente tab (totals
 * only) and the super users' screen: how useful the answers were, why the
 * 👎, and who uses Pipo the most.
 */

export const PERIODS = [7, 30, 90] as const;
export type PeriodDays = (typeof PERIODS)[number];

/** 7, 30 or 90 days. */
export function PeriodToggle({ value, onChange }: { value: PeriodDays; onChange: (days: PeriodDays) => void }) {
  return (
    <ToggleGroup
      aria-label="Período"
      value={[String(value)]}
      onValueChange={(next) => next[0] && onChange(Number(next[0]) as PeriodDays)}
      variant="outline"
      size="sm"
      spacing={0}
    >
      {PERIODS.map((days) => (
        <ToggleGroupItem key={days} value={String(days)} aria-label={`Últimos ${days} dias`} className="tabular-nums">
          {days}d
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** The useful share's change in percentage points ("+6 p.p."). */
function PointsChange({ current, previous }: { current: AssistantRatingCount; previous: AssistantRatingCount }) {
  const change = usefulChange(current, previous);
  if (change === null) return <span className="text-xs text-muted-foreground">sem avaliações no período anterior</span>;
  const Icon = change === 0 ? Minus : change > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <span
        className={cn(
          "inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-semibold tabular-nums",
          change === 0 ? "bg-muted text-foreground" : change > 0 ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"
        )}
      >
        <Icon className="size-3.5" aria-hidden />
        {change === 0 ? "igual" : `${change > 0 ? "+" : "−"}${Math.abs(change)} p.p.`}
      </span>
      vs. anterior
    </span>
  );
}

/** 👍 against 👎 as one bar, the counts beside it. */
export function RatingSplit({ count, className }: { count: AssistantRatingCount; className?: string }) {
  const total = count.up + count.down;
  const up = total ? (count.up / total) * 100 : 0;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div
        className="flex h-2 overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={`${count.up} úteis e ${count.down} não úteis`}
      >
        {total > 0 && (
          <>
            <span className="h-full bg-success transition-[width] duration-500" style={{ width: `${up}%` }} />
            <span className="h-full bg-destructive/80 transition-[width] duration-500" style={{ width: `${100 - up}%` }} />
          </>
        )}
      </div>
      <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
        <span className="inline-flex items-center gap-1">
          <ThumbsUp className="size-3.5 text-success" aria-hidden /> {count.up}
        </span>
        <span className="inline-flex items-center gap-1">
          {count.down} <ThumbsDown className="size-3.5 text-destructive" aria-hidden />
        </span>
      </div>
    </div>
  );
}

/** The three numbers on top: useful share, ratings, answers rated. */
export function QualityTiles({
  current,
  previous,
  answers,
  extra,
}: {
  current: AssistantRatingCount;
  previous: AssistantRatingCount;
  answers: number;
  /** A fourth tile (the admin's pending reviews). */
  extra?: React.ReactNode;
}) {
  const rate = usefulRate(current);
  const share = ratedShare(current, answers);
  return (
    <div className={cn("grid gap-3 sm:grid-cols-3", extra && "lg:grid-cols-4")}>
      <StatTile label="Respostas úteis" value={rate === null ? "—" : percent.format(rate)}>
        <PointsChange current={current} previous={previous} />
      </StatTile>
      <StatTile label="Avaliações" value={String(current.up + current.down)}>
        <RatingSplit count={current} className="mt-1" />
      </StatTile>
      <StatTile label="Respostas no período" value={answers.toLocaleString("pt-BR")}>
        <span className="text-xs text-muted-foreground">
          {share === null ? "nenhuma pergunta" : `${percent.format(share)} avaliadas`}
        </span>
      </StatTile>
      {extra}
    </div>
  );
}

/** Why the 👎, most first. */
export function ReasonsList({ reasons }: { reasons: AssistantReasonCount[] }) {
  const total = reasons.reduce((sum, reason) => sum + reason.count, 0);
  return (
    <RankedList
      label="Motivos de não ter ajudado"
      empty="Nenhum motivo marcado no período."
      rows={reasons.map(({ reason, count }) => {
        const meta = FEEDBACK_REASONS.find((item) => item.value === reason);
        const Icon = meta?.icon;
        return {
          key: reason,
          label: (
            <span className="inline-flex items-center gap-1.5">
              {Icon && <Icon className="size-3.5 text-muted-foreground" aria-hidden />}
              {meta?.label ?? reason}
            </span>
          ),
          amount: count,
          value: String(count),
          detail: total ? percent.format(count / total) : undefined,
        };
      })}
    />
  );
}

/** Who uses Pipo the most: questions, tokens, cost and the last question. */
export function PeopleUsage<P extends AssistantPersonUsage>({
  people,
  empty = "Ninguém usou o Pipo no período.",
  detail,
}: {
  people: P[];
  empty?: string;
  /** More under the name (the stores of each person, in the admin). */
  detail?: (person: P) => React.ReactNode;
}) {
  if (people.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  const max = Math.max(...people.map((person) => person.questions), 1);
  return (
    <ol aria-label="Quem mais usa o Pipo" className="grid gap-3">
      {people.map((person, index) => {
        const name = person.user ? (person.user.name ?? person.user.email) : "Conta apagada";
        return (
          <li key={person.user?.id ?? `gone-${index}`} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
            <div className="relative row-span-2">
              {person.user ? (
                <UserAvatar user={person.user} className="size-9" />
              ) : (
                <Avatar className="size-9">
                  <AvatarFallback>
                    <UserX className="size-4" aria-hidden />
                  </AvatarFallback>
                </Avatar>
              )}
              {index < 3 && (
                <span
                  aria-hidden
                  className={cn(
                    "absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full text-[0.6rem] font-bold ring-2 ring-card",
                    index === 0 ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"
                  )}
                >
                  {index + 1}
                </span>
              )}
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {person.user && person.user.name ? `${person.user.email} · ` : ""}
                {person.lastUsedAt ? `última ${timeAgo(person.lastUsedAt)}` : ""}
                {detail?.(person)}
              </p>
            </div>
            <div className="row-span-2 text-right">
              <p className="text-sm font-semibold tabular-nums">
                {person.questions} {person.questions === 1 ? "pergunta" : "perguntas"}
              </p>
              <p className="text-xs text-muted-foreground tabular-nums">
                {formatTokens(person.tokens.input + person.tokens.output)} tokens · {formatUsd(person.cost)}
              </p>
            </div>
            <span className="col-start-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span
                className="block h-full rounded-full bg-primary transition-[width] duration-500"
                style={{ width: `${Math.max(2, (person.questions / max) * 100)}%` }}
              />
            </span>
          </li>
        );
      })}
    </ol>
  );
}
