"use client";

import type { ColumnDef, Row } from "@/components/app/data-table/features";
import { CalendarDays, Clock, Tag } from "lucide-react";
import type { Promotion } from "@react-menu/contracts";
import type { ColumnsConfig } from "@/components/data-table";
import { COLUMN_TITLE, DataTableColumnHeader } from "@/components/app/data-table/data-table-column-header";
import DataTableColumnCell from "@/components/app/data-table/data-table-column-cell";
import { cellButtonSize } from "@/components/app/data-table/density";
import { DiscountStatusBadge } from "@/components/app/discounts/discount-status-badge";
import { validityLabel } from "@/components/app/discounts/validity-field";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { DAY_NAMES, WEEK_ORDER } from "@/lib/opening-hours";
import { formatDateTime } from "@/lib/date-time";
import { PromotionActions } from "./promotion-actions";

/** "Todos os dias", "Seg a Sex", "Sáb e Dom", "Seg, Qua e Sex". */
export function weekdaysLabel(weekdays: number[] | null) {
  if (!weekdays || weekdays.length === 7) return "Todos os dias";
  const ordered = WEEK_ORDER.filter((day) => weekdays.includes(day));
  const short = (day: number) => DAY_NAMES[day].slice(0, 3);
  const positions = ordered.map((day) => WEEK_ORDER.indexOf(day));
  const consecutive = positions.every((position, i) => i === 0 || position === positions[i - 1] + 1);
  if (consecutive && ordered.length > 2) return `${short(ordered[0])} a ${short(ordered[ordered.length - 1])}`;
  if (ordered.length === 1) return DAY_NAMES[ordered[0]];
  return `${ordered.slice(0, -1).map(short).join(", ")} e ${short(ordered[ordered.length - 1])}`;
}

/** "O dia todo" or "11:00–14:00". */
export const hoursLabel = (promotion: Pick<Promotion, "startTime" | "endTime">) =>
  promotion.startTime && promotion.endTime ? `${promotion.startTime}–${promotion.endTime}` : "O dia todo";

/** "Pastéis salgados, Pastel de carne +3". */
export function coverageLabel(promotion: Promotion) {
  const names = [...promotion.categories.map((category) => category.name), ...promotion.items.map((item) => item.name)];
  return names.length > 2 ? `${names.slice(0, 2).join(", ")} +${names.length - 2}` : names.join(", ");
}

function DiscountChip({ promotion }: { promotion: Promotion }) {
  return (
    <Badge className="bg-primary/10 font-semibold text-primary tabular-nums" variant="secondary">
      {promotion.label}
    </Badge>
  );
}

export const promotionColumns: ColumnDef<Promotion>[] = [
  {
    id: "name",
    accessorKey: "name",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Promoção" />,
    cell: ({ row }) => (
      <DataTableColumnCell>
        <span className="flex min-w-44 items-center gap-2 font-medium">
          {row.original.name}
          <DiscountChip promotion={row.original} />
        </span>
        <span className="block max-w-72 truncate text-xs text-muted-foreground">{coverageLabel(row.original)}</span>
      </DataTableColumnCell>
    ),
    meta: { name: "Promoção" },
  },
  {
    id: "status",
    accessorKey: "status",
    header: () => <span className={COLUMN_TITLE}>Situação</span>,
    cell: ({ row }) => (
      <DataTableColumnCell>
        <DiscountStatusBadge status={row.original.status} running={row.original.running} />
      </DataTableColumnCell>
    ),
    enableSorting: false,
    meta: { name: "Situação" },
  },
  {
    id: "when",
    header: () => <span className={COLUMN_TITLE}>Quando</span>,
    cell: ({ row }) => (
      <DataTableColumnCell>
        <span className="block whitespace-nowrap">{weekdaysLabel(row.original.weekdays)}</span>
        <span className="block text-xs whitespace-nowrap text-muted-foreground tabular-nums">{hoursLabel(row.original)}</span>
      </DataTableColumnCell>
    ),
    enableSorting: false,
    meta: { name: "Quando" },
  },
  {
    id: "period",
    header: () => <span className={COLUMN_TITLE}>Período</span>,
    cell: ({ row }) => (
      <DataTableColumnCell>
        <span className="whitespace-nowrap text-muted-foreground">
          {validityLabel(row.original.startsOn, row.original.endsOn)}
        </span>
      </DataTableColumnCell>
    ),
    enableSorting: false,
    meta: { name: "Período" },
  },
  {
    id: "createdAt",
    accessorKey: "createdAt",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Criada em" />,
    cell: ({ row }) => (
      <DataTableColumnCell>
        <span className="whitespace-nowrap text-muted-foreground tabular-nums">{formatDateTime(row.original.createdAt)}</span>
      </DataTableColumnCell>
    ),
    meta: { name: "Criada em" },
  },
  {
    id: "actions",
    header: () => <span className="sr-only">Ações</span>,
    cell: ({ row, table }) => (
      <DataTableColumnCell>
        <PromotionActions promotion={row.original} size={cellButtonSize(table.options.meta?.density)} />
      </DataTableColumnCell>
    ),
    enableSorting: false,
    enableHiding: false,
  },
];

export const promotionColumnsConfig: ColumnsConfig[] = [
  { key: "name", searchable: true },
  {
    key: "status",
    title: "Situação",
    filterOptions: [
      { label: "Ativa", value: "active" },
      { label: "Agendada", value: "scheduled" },
      { label: "Pausada", value: "paused" },
      { label: "Encerrada", value: "ended" },
    ],
  },
];

/** A promotion on phones. */
function PromotionCard({ row }: { row: Row<Promotion> }) {
  const promotion = row.original;
  return (
    <Card className="gap-2 border-border bg-card p-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h3 className="flex flex-wrap items-center gap-2 leading-tight font-semibold">
            {promotion.name}
            <DiscountChip promotion={promotion} />
          </h3>
          <DiscountStatusBadge status={promotion.status} running={promotion.running} />
        </div>
        <PromotionActions promotion={promotion} size="icon-xs" />
      </div>
      <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
        <li className="flex items-center gap-1.5">
          <Tag aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{coverageLabel(promotion)}</span>
        </li>
        <li className="flex items-center gap-1.5">
          <Clock aria-hidden className="size-3.5 shrink-0" />
          {weekdaysLabel(promotion.weekdays)} · {hoursLabel(promotion)}
        </li>
        <li className="flex items-center gap-1.5">
          <CalendarDays aria-hidden className="size-3.5 shrink-0" />
          {validityLabel(promotion.startsOn, promotion.endsOn)}
        </li>
      </ul>
    </Card>
  );
}

export const renderPromotionCard = (row: Row<Promotion>) => <PromotionCard row={row} />;
