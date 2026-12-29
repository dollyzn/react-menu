"use client";

import type {
  AssistantFoundOrders,
  AssistantKitchenQueue,
  AssistantOrderDetails,
  AssistantOrdersNow,
  AssistantPayLater,
} from "@react-menu/contracts";
import { RankedList } from "@/components/app/ranked-list";
import { StaffNotes } from "@/components/app/staff-notes";
import { Badge } from "@/components/ui/badge";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CHANNEL, PAYMENT, STATUS } from "@/app/app/(dashboard)/stores/[store]/orders/order-labels";
import { formatDay } from "@/lib/report-period";
import { cn } from "@/lib/utils";
import { formatCurrencyBRL } from "@/utils/string";
import { ResultCard, time } from "./result-card";

/** Pipo's cards about orders: the board now, the kitchen's queue, a search, one order, what is owed. */

export function OrdersNowCard({ data }: { data: AssistantOrdersNow }) {
  const late = data.orders.filter((order) => order.late).length;
  return (
    <ResultCard
      title="Pedidos em andamento"
      description={`${data.orders.length} abertos · ${late} passando de ${data.etaMinutes} min`}
    >
      {data.orders.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum pedido aberto agora.</p>
      ) : (
        <ItemGroup className="gap-1">
          {data.orders.slice(0, 8).map((order) => (
            <Item key={order.id} variant="muted" size="xs">
              <ItemContent className="min-w-0">
                <ItemTitle className="w-full">
                  <span className="tabular-nums text-muted-foreground">#{order.number}</span>
                  <span className="truncate">{order.customerName}</span>
                  {/* A partner's order (ADR 0024): whose it is. */}
                  {order.partnerName && (
                    <span className="shrink-0 rounded-full bg-partner/15 px-1.5 text-[0.7rem] text-partner">{order.partnerName}</span>
                  )}
                </ItemTitle>
                <ItemDescription className="line-clamp-1">
                  {order.cancelRequested && <span className="font-medium text-destructive">Cancelamento pedido · </span>}
                  {order.items}
                </ItemDescription>
              </ItemContent>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <Badge variant={order.late ? "destructive" : "outline"} className="tabular-nums">
                  {order.minutes} min
                </Badge>
                <span className={cn("rounded-full px-1.5 text-[0.7rem]", STATUS[order.status].tone)}>
                  {STATUS[order.status].label}
                </span>
              </div>
            </Item>
          ))}
        </ItemGroup>
      )}
    </ResultCard>
  );
}

/** What to make, in the kitchen's order: the batch, its notes and whose it is. */
export function KitchenQueueCard({ data }: { data: AssistantKitchenQueue }) {
  const shown = data.batches.slice(0, 8);
  const more = data.total - shown.length;
  return (
    <ResultCard
      title="Fila da cozinha"
      description={`${data.units} ${data.units === 1 ? "unidade" : "unidades"} para fazer · ${data.total} ${data.total === 1 ? "lote" : "lotes"}`}
    >
      {data.batches.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nada para fazer agora.</p>
      ) : (
        <ItemGroup className="gap-1">
          {shown.map((batch) => (
            <Item key={batch.key} variant="muted" size="xs" className="items-start">
              <span className="shrink-0 text-sm font-semibold tabular-nums">{batch.quantity}×</span>
              <ItemContent className="min-w-0">
                <ItemTitle className="w-full">
                  <span className="min-w-0 break-words">{batch.name}</span>
                </ItemTitle>
                {batch.addons.length > 0 && <ItemDescription className="line-clamp-none">{batch.addons.join(", ")}</ItemDescription>}
                <StaffNotes item={batch.notes} order={batch.orderNotes} className="my-0.5 text-xs" />
                <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground tabular-nums">
                  {batch.orders.map((order) => (
                    <span key={order.id}>
                      #{order.number}
                      {order.date && ` de ${formatDay(order.date)}`}
                      {batch.orders.length > 1 && ` (${order.quantity})`}
                      {order.partnerName && <span className="text-partner"> {order.partnerName}</span>}
                      {order.cancelRequested && <span className="font-medium text-destructive"> cancelamento pedido</span>}
                    </span>
                  ))}
                </p>
              </ItemContent>
            </Item>
          ))}
        </ItemGroup>
      )}
      {more > 0 && <p className="text-xs text-muted-foreground">E mais {more} {more === 1 ? "lote" : "lotes"} na tela da Cozinha.</p>}
    </ResultCard>
  );
}

export function FoundOrdersCard({ data }: { data: AssistantFoundOrders }) {
  return (
    <ResultCard title="Pedidos encontrados" description={data.total > data.orders.length ? `${data.orders.length} de ${data.total}` : `${data.total} pedidos`}>
      {data.orders.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum pedido com esses filtros.</p>
      ) : (
        <Table className="text-xs">
          <TableHeader>
            <TableRow>
              <TableHead>Pedido</TableHead>
              <TableHead>Cliente</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.orders.map((order) => (
              <TableRow key={order.id}>
                <TableCell className="tabular-nums">
                  #{order.number}
                  <span className="block text-muted-foreground">{formatDay(order.date)}</span>
                </TableCell>
                <TableCell className="max-w-28 truncate">{order.customerName}</TableCell>
                <TableCell>
                  <span className={cn("rounded-full px-1.5 py-0.5 text-[0.7rem]", STATUS[order.status].tone)}>
                    {STATUS[order.status].label}
                  </span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatCurrencyBRL(order.total)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </ResultCard>
  );
}

export function PayLaterCard({ data }: { data: AssistantPayLater }) {
  return (
    <ResultCard
      title={data.search ? `Fiado em aberto: “${data.search}”` : "Fiado em aberto"}
      description={`${data.count} ${data.count === 1 ? "pedido" : "pedidos"} · ${formatCurrencyBRL(data.total)} a receber`}
    >
      <RankedList
        label="Quem deve mais"
        limit={6}
        empty={data.search ? "Nenhum fiado em aberto com essa busca." : "Ninguém está devendo."}
        rows={data.debtors.map((debtor) => ({
          key: `${debtor.name}-${debtor.phone}`,
          label: debtor.phone ? `${debtor.name} · ${debtor.phone}` : debtor.name,
          amount: debtor.due,
          value: formatCurrencyBRL(debtor.due),
          detail:
            debtor.list && debtor.list.length <= 2
              ? debtor.list.map((order) => `#${order.number} de ${formatDay(order.date)}`).join(", ")
              : debtor.orders === 1
                ? "1 pedido"
                : `${debtor.orders} pedidos`,
        }))}
      />
    </ResultCard>
  );
}

/** What was taken off or added to the lines' subtotal, when something was. */
function OrderAdjustments({ data }: { data: AssistantOrderDetails }) {
  const rows = [
    { label: "Cupom", value: -(data.couponDiscount ?? 0) },
    { label: "Desconto", value: -(data.discount ?? 0) },
    { label: "Acréscimo", value: data.surcharge ?? 0 },
  ].filter((row) => row.value !== 0);
  if (rows.length === 0) return null;
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 border-t pt-2 text-xs text-muted-foreground tabular-nums">
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <dt>{row.label}</dt>
          <dd className="text-right">
            {row.value < 0 ? "−" : "+"}
            {formatCurrencyBRL(Math.abs(row.value))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function OrderDetailsCard({ data }: { data: AssistantOrderDetails }) {
  const Channel = CHANNEL[data.channel].icon;
  return (
    <ResultCard
      title={`Pedido #${data.number} · ${data.customerName}`}
      description={`${formatDay(data.date)} às ${time(data.createdAt)} · ${CHANNEL[data.channel].label}${data.customerPhone ? ` · ${data.customerPhone}` : ""}`}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={cn("rounded-full px-2 py-0.5 text-xs", STATUS[data.status].tone)}>{STATUS[data.status].label}</span>
        <Badge variant="outline">
          <Channel />
          {PAYMENT[data.paymentMethod]}
        </Badge>
        {data.payLater && <Badge variant="secondary">Pagar depois</Badge>}
      </div>
      <ul className="flex flex-col gap-1.5 text-sm">
        {data.lines.map((line, index) => (
          <li key={index} className="flex justify-between gap-3">
            <span className="min-w-0">
              <span className="tabular-nums">{line.quantity}× </span>
              {line.name}
              {line.addons.length > 0 && <span className="block text-xs text-muted-foreground">{line.addons.join(", ")}</span>}
              {line.notes && <span className="block text-xs text-muted-foreground italic">“{line.notes}”</span>}
            </span>
            <span className="shrink-0 tabular-nums">{formatCurrencyBRL(line.total)}</span>
          </li>
        ))}
      </ul>
      <StaffNotes order={data.notes} />
      <OrderAdjustments data={data} />
      <div className="flex justify-between border-t pt-2 text-sm">
        <span className="text-muted-foreground">
          {data.amountDue > 0 ? `Falta receber ${formatCurrencyBRL(data.amountDue)}` : "Pago"}
        </span>
        <span className="font-semibold tabular-nums">{formatCurrencyBRL(data.total)}</span>
      </div>
    </ResultCard>
  );
}
