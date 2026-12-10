"use client";

import type { ColumnDef, Row } from "@/components/app/data-table/features";
import { CalendarDays, ShieldCheck, Users } from "lucide-react";
import type { Coupon } from "@react-menu/contracts";
import type { ColumnsConfig } from "@/components/data-table";
import { COLUMN_TITLE, DataTableColumnHeader } from "@/components/app/data-table/data-table-column-header";
import DataTableColumnCell from "@/components/app/data-table/data-table-column-cell";
import { cellButtonSize } from "@/components/app/data-table/density";
import { DiscountStatusBadge } from "@/components/app/discounts/discount-status-badge";
import { validityLabel } from "@/components/app/discounts/validity-field";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { couponSummary } from "@/lib/discounts";
import { formatCurrencyBRL } from "@/utils/string";
import { CouponActions } from "./coupon-actions";

/** The code as customers type it: monospaced, on a dashed "ticket". */
function CouponCode({ code }: { code: string }) {
  return (
    <span className="inline-flex rounded-md border border-dashed border-primary/50 bg-primary/5 px-2 py-0.5 font-mono text-sm font-semibold tracking-wider text-primary">
      {code}
    </span>
  );
}

/** "12 de 50" with a bar, or "12 usos". */
function Uses({ coupon }: { coupon: Coupon }) {
  if (coupon.usageLimit === null)
    return <span className="tabular-nums">{coupon.uses === 1 ? "1 uso" : `${coupon.uses} usos`}</span>;
  return (
    <span className="flex min-w-24 flex-col gap-1">
      <span className="tabular-nums">
        {coupon.uses} de {coupon.usageLimit}
      </span>
      <Progress
        value={Math.min(100, (coupon.uses / coupon.usageLimit) * 100)}
        aria-label={`${coupon.uses} de ${coupon.usageLimit} usos`}
        className="h-1"
      />
    </span>
  );
}

/** "1 por cliente · primeiro pedido". */
function rulesLabel(coupon: Coupon) {
  const parts: string[] = [];
  if (coupon.perCustomerLimit !== null) parts.push(`${coupon.perCustomerLimit} por cliente`);
  if (coupon.firstOrderOnly) parts.push("só primeiro pedido");
  return parts.join(" · ");
}

export const couponColumns: ColumnDef<Coupon>[] = [
  {
    id: "code",
    accessorKey: "code",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Cupom" />,
    cell: ({ row }) => (
      <DataTableColumnCell>
        <span className="flex min-w-44 flex-col items-start gap-1">
          <CouponCode code={row.original.code} />
          <span className="text-xs text-muted-foreground">{couponSummary(row.original)}</span>
        </span>
      </DataTableColumnCell>
    ),
    meta: { name: "Cupom" },
  },
  {
    id: "status",
    accessorKey: "status",
    header: () => <span className={COLUMN_TITLE}>Situação</span>,
    cell: ({ row }) => (
      <DataTableColumnCell>
        <DiscountStatusBadge status={row.original.status} coupon />
      </DataTableColumnCell>
    ),
    enableSorting: false,
    meta: { name: "Situação" },
  },
  {
    id: "uses",
    accessorKey: "uses",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Usos" />,
    cell: ({ row }) => (
      <DataTableColumnCell>
        <Uses coupon={row.original} />
      </DataTableColumnCell>
    ),
    meta: { name: "Usos" },
  },
  {
    id: "discountTotal",
    accessorKey: "discountTotal",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Descontado" />,
    cell: ({ row }) => (
      <DataTableColumnCell>
        <span className="tabular-nums">{formatCurrencyBRL(row.original.discountTotal)}</span>
      </DataTableColumnCell>
    ),
    meta: { name: "Descontado" },
  },
  {
    id: "endsOn",
    accessorKey: "endsOn",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Período" />,
    cell: ({ row }) => (
      <DataTableColumnCell>
        <span className="block whitespace-nowrap text-muted-foreground">
          {validityLabel(row.original.startsOn, row.original.endsOn)}
        </span>
        {rulesLabel(row.original) && (
          <span className="block text-xs whitespace-nowrap text-muted-foreground">{rulesLabel(row.original)}</span>
        )}
      </DataTableColumnCell>
    ),
    meta: { name: "Período" },
  },
  {
    id: "actions",
    header: () => <span className="sr-only">Ações</span>,
    cell: ({ row, table }) => (
      <DataTableColumnCell>
        <CouponActions coupon={row.original} size={cellButtonSize(table.options.meta?.density)} />
      </DataTableColumnCell>
    ),
    enableSorting: false,
    enableHiding: false,
  },
];

export const couponColumnsConfig: ColumnsConfig[] = [
  { key: "code", searchable: true },
  {
    key: "status",
    title: "Situação",
    filterOptions: [
      { label: "Ativo", value: "active" },
      { label: "Agendado", value: "scheduled" },
      { label: "Pausado", value: "paused" },
      { label: "Encerrado", value: "ended" },
    ],
  },
];

function CouponCard({ row }: { row: Row<Coupon> }) {
  const coupon = row.original;
  return (
    <Card className="gap-2 border-border bg-card p-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          <CouponCode code={coupon.code} />
          <p className="text-sm">{couponSummary(coupon)}</p>
          {coupon.description && <p className="text-xs text-muted-foreground">{coupon.description}</p>}
        </div>
        <CouponActions coupon={coupon} size="icon-xs" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <DiscountStatusBadge status={coupon.status} coupon />
      </div>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Usos</dt>
          <dd>
            <Uses coupon={coupon} />
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Descontado</dt>
          <dd className="tabular-nums">{formatCurrencyBRL(coupon.discountTotal)}</dd>
        </div>
      </dl>
      <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
        <li className="flex items-center gap-1.5">
          <CalendarDays aria-hidden className="size-3.5 shrink-0" />
          {validityLabel(coupon.startsOn, coupon.endsOn)}
        </li>
        {coupon.perCustomerLimit !== null && (
          <li className="flex items-center gap-1.5">
            <Users aria-hidden className="size-3.5 shrink-0" />
            {coupon.perCustomerLimit} por cliente
          </li>
        )}
        {coupon.firstOrderOnly && (
          <li className="flex items-center gap-1.5">
            <ShieldCheck aria-hidden className="size-3.5 shrink-0" />
            Só no primeiro pedido
          </li>
        )}
      </ul>
    </Card>
  );
}

export const renderCouponCard = (row: Row<Coupon>) => <CouponCard row={row} />;
