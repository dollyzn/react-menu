"use client";

import { Bar, BarChart, CartesianGrid, XAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { formatDay, formatWeekday } from "@/lib/report-period";
import { cn } from "@/lib/utils";

/** A tool's result in the reply: one bordered card, title and a line under it. */
export function ResultCard({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-3 text-card-foreground", className)}>
      <header className="flex flex-col gap-0.5">
        <h3 className="text-sm font-medium">{title}</h3>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </header>
      {children}
    </section>
  );
}

export function Figure({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg bg-muted/50 px-2.5 py-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="truncate text-base font-semibold tabular-nums">{value}</span>
      {children}
    </div>
  );
}

export const period = (from: string, to: string) => (from === to ? formatWeekday(from) : `${formatDay(from)} a ${formatDay(to)}`);

/** The time of day in the store's time zone ("18:30"). */
export const time = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }) : null;

const chartConfig = {
  revenue: { label: "Faturamento", color: "var(--primary)" },
  units: { label: "Unidades", color: "var(--primary)" },
  orders: { label: "Pedidos", color: "var(--primary)" },
} satisfies ChartConfig;

/** One series in `--primary`, value in the tooltip (no legend for one series). */
export function MiniBars<T extends object>({
  data,
  x,
  y,
  format,
  label,
}: {
  data: T[];
  x: string;
  y: keyof typeof chartConfig;
  format: (row: T) => { title: string; value: string };
  label: string;
}) {
  return (
    <figure className="flex flex-col gap-1">
      <ChartContainer config={chartConfig} className="aspect-auto h-32 w-full">
        <BarChart data={data} margin={{ left: 0, right: 0, top: 4 }} accessibilityLayer>
          <CartesianGrid vertical={false} />
          <XAxis dataKey={x} tickLine={false} axisLine={false} tickMargin={6} minTickGap={16} fontSize={11} />
          <ChartTooltip
            cursor={{ fillOpacity: 0.5 }}
            content={({ active, payload }) => {
              const row = active ? (payload?.[0]?.payload as T | undefined) : undefined;
              if (!row) return null;
              const { title, value } = format(row);
              return (
                <div className="grid gap-0.5 rounded-lg border bg-background px-2.5 py-1.5 text-xs shadow-xl">
                  <span className="text-muted-foreground">{title}</span>
                  <span className="text-sm font-semibold tabular-nums">{value}</span>
                </div>
              );
            }}
          />
          <Bar dataKey={y} fill={`var(--color-${y})`} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ChartContainer>
      <figcaption className="sr-only">{label}</figcaption>
    </figure>
  );
}
