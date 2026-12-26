"use client";

import { Bar, BarChart, XAxis } from "recharts";
import type { DashboardToday } from "@react-menu/contracts";
import { Delta, percent } from "@/components/app/stat-tile";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { formatCount, plural } from "@/lib/plural";
import { formatWeekday } from "@/lib/report-period";
import { sameDayLastWeek } from "./pace-chart";

const visitsConfig = { visits: { label: "Visitas", color: "var(--primary)" } } satisfies ChartConfig;

/** "Cardápio online": visits, how many became orders, and the last 14 days. */
export function VisitsCard({ data }: { data: DashboardToday }) {
  const { visits } = data;
  const { label } = sameDayLastWeek(data.date);
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Cardápio online</CardTitle>
        <CardDescription>Visitas e quantas viraram pedido</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-1">
            <span className="text-sm text-muted-foreground">Visitas hoje</span>
            <span className="text-2xl font-semibold">{formatCount(visits.today)}</span>
            <Delta
              current={visits.today}
              previous={visits.lastWeek}
              against={`vs. ${label}`}
              shortAgainst={`vs. ${label}`}
              empty={`nenhuma ${sameDayLastWeek(data.date).on}`}
            />
          </div>
          <div className="grid content-start gap-1">
            <span className="text-sm text-muted-foreground">Conversão</span>
            <span className="text-2xl font-semibold">
              {visits.conversion === null ? "—" : percent.format(visits.conversion)}
            </span>
            <span className="text-xs text-muted-foreground">
              {plural(visits.onlineOrders, "pedido online", "pedidos online")}
            </span>
          </div>
        </div>
        <div className="mt-auto">
          <span className="text-xs text-muted-foreground">Últimos 14 dias</span>
          <ChartContainer config={visitsConfig} className="aspect-auto h-24 w-full">
            <BarChart data={visits.daily} margin={{ left: 0, right: 0, top: 4, bottom: 0 }} accessibilityLayer>
              <XAxis dataKey="date" hide />
              <ChartTooltip
                cursor={{ fillOpacity: 0.6 }}
                content={({ active, payload }) => {
                  const day = active ? (payload?.[0]?.payload as DashboardToday["visits"]["daily"][number]) : undefined;
                  return day ? (
                    <div className="grid gap-0.5 rounded-lg border bg-background px-2.5 py-1.5 text-xs shadow-xl">
                      <span className="text-muted-foreground">{formatWeekday(day.date)}</span>
                      <span className="text-sm font-semibold tabular-nums">{plural(day.visits, "visita", "visitas")}</span>
                    </div>
                  ) : null;
                }}
              />
              <Bar dataKey="visits" fill="var(--color-visits)" radius={[4, 4, 0, 0]} maxBarSize={24} />
            </BarChart>
          </ChartContainer>
          {/* A div, not the table: a table ignores sr-only's 1px box and stretches the page. */}
          <div className="sr-only">
            <table>
              <caption>Visitas nos últimos 14 dias</caption>
              <tbody>
                {visits.daily.map((day) => (
                  <tr key={day.date}>
                    <th scope="row">{formatWeekday(day.date)}</th>
                    <td>{plural(day.visits, "visita", "visitas")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
