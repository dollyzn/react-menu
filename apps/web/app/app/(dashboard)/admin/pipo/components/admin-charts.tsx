"use client";

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import type { AssistantAdminOverview, AssistantAdminUsage } from "@react-menu/contracts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { formatUsd } from "@/lib/assistant-feedback";
import { formatDay, formatWeekday } from "@/lib/report-period";

const ratingsConfig = {
  up: { label: "Úteis", color: "var(--success)" },
  down: { label: "Não ajudaram", color: "var(--destructive)" },
} satisfies ChartConfig;

const usageConfig = {
  questions: { label: "Perguntas", color: "var(--primary)" },
} satisfies ChartConfig;

/** Value first (strong), what it is after (muted): as the reports' tooltips. */
function TooltipCard({ title, lines }: { title: string; lines: [string, string][] }) {
  return (
    <div className="grid min-w-40 gap-1 rounded-lg border bg-background px-2.5 py-1.5 text-xs shadow-xl">
      <span className="text-muted-foreground">{title}</span>
      {lines.map(([value, label]) => (
        <span key={label} className="flex items-baseline justify-between gap-3">
          <span className="text-muted-foreground">{label}</span>
          <span className="font-semibold tabular-nums">{value}</span>
        </span>
      ))}
    </div>
  );
}

const axes = (format: (value: number) => string) => (
  <>
    <CartesianGrid vertical={false} />
    <XAxis
      dataKey="date"
      tickLine={false}
      axisLine={false}
      tickMargin={8}
      minTickGap={24}
      tickFormatter={(value: string) => formatDay(value)}
    />
    <YAxis tickLine={false} axisLine={false} width={40} allowDecimals={false} tickFormatter={format} />
  </>
);

/** 👍 over 👎 per day, stacked. */
export function DailyRatingsChart({ daily }: { daily: AssistantAdminOverview["daily"] }) {
  type Day = (typeof daily)[number];
  return (
    <>
      <ChartContainer config={ratingsConfig} className="aspect-auto h-56 w-full">
        <BarChart data={daily} margin={{ left: 0, right: 8, top: 8 }} accessibilityLayer>
          {axes((value) => String(value))}
          <ChartTooltip
            cursor={{ fillOpacity: 0.6 }}
            content={({ active, payload }) => {
              const day = active ? (payload?.[0]?.payload as Day | undefined) : undefined;
              return day ? (
                <TooltipCard
                  title={formatWeekday(day.date)}
                  lines={[
                    [String(day.up), "Úteis"],
                    [String(day.down), "Não ajudaram"],
                  ]}
                />
              ) : null;
            }}
          />
          <Bar dataKey="up" stackId="rating" fill="var(--color-up)" maxBarSize={20} />
          <Bar dataKey="down" stackId="rating" fill="var(--color-down)" radius={[4, 4, 0, 0]} maxBarSize={20} />
        </BarChart>
      </ChartContainer>
      <div className="sr-only">
        <table>
          <caption>Avaliações por dia</caption>
          <tbody>
            {daily.map((day) => (
              <tr key={day.date}>
                <th scope="row">{formatWeekday(day.date)}</th>
                <td>{day.up} úteis</td>
                <td>{day.down} não ajudaram</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Questions per day, with the day's cost in the tooltip. */
export function DailyUsageChart({ daily }: { daily: AssistantAdminUsage["daily"] }) {
  type Day = (typeof daily)[number];
  return (
    <>
      <ChartContainer config={usageConfig} className="aspect-auto h-56 w-full">
        <BarChart data={daily} margin={{ left: 0, right: 8, top: 8 }} accessibilityLayer>
          {axes((value) => String(value))}
          <ChartTooltip
            cursor={{ fillOpacity: 0.6 }}
            content={({ active, payload }) => {
              const day = active ? (payload?.[0]?.payload as Day | undefined) : undefined;
              return day ? (
                <TooltipCard
                  title={formatWeekday(day.date)}
                  lines={[
                    [String(day.questions), "Perguntas"],
                    [formatUsd(day.cost), "Custo estimado"],
                  ]}
                />
              ) : null;
            }}
          />
          <Bar dataKey="questions" fill="var(--color-questions)" radius={[4, 4, 0, 0]} maxBarSize={20} />
        </BarChart>
      </ChartContainer>
      <div className="sr-only">
        <table>
          <caption>Perguntas e custo por dia</caption>
          <tbody>
            {daily.map((day) => (
              <tr key={day.date}>
                <th scope="row">{formatWeekday(day.date)}</th>
                <td>{day.questions} perguntas</td>
                <td>{formatUsd(day.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
