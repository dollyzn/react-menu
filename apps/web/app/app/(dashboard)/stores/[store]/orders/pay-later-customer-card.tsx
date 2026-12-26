"use client";

import { useState } from "react";
import { format, formatDistanceToNowStrict, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import { Banknote, Phone } from "lucide-react";
import type { PayLaterCustomer, PayLaterOrder } from "@react-menu/contracts";
import { Icons } from "@/components/app/icons";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { initialsOf } from "@/lib/initials";
import { linesSummary } from "@/lib/order-line";
import { callHref, phoneDigits, whatsAppHref } from "@/lib/phone-links";
import { cn } from "@/lib/utils";
import { formatCurrencyBRL, formatPhoneBR } from "@/utils/string";
import { placedAt } from "./order-labels";

/** Orders shown per customer before "Ver mais". */
const FIRST_ORDERS = 4;

/** What the counter sends on WhatsApp to charge: the total and the orders. */
function chargeMessage(customer: PayLaterCustomer, storeName: string | undefined) {
  const first = customer.name.split(/\s+/)[0];
  const orders = customer.orders.map((order) => `#${order.number} (${format(parseISO(order.createdAt), "dd/MM")})`).join(", ");
  return (
    `Olá, ${first}! ${storeName ? `Aqui é da ${storeName}. ` : ""}` +
    `Ficou em aberto ${formatCurrencyBRL(customer.due)} ${customer.orders.length === 1 ? "do pedido" : "dos pedidos"} ${orders}. ` +
    "Quando puder, é só acertar com a gente. Obrigado!"
  );
}

/** One customer: who, how much and since when; their orders to tick; "Receber". */
export function PayLaterCustomerCard({
  customer,
  storeName,
  onReceive,
}: {
  customer: PayLaterCustomer;
  storeName: string | undefined;
  onReceive: (orders: PayLaterOrder[]) => void;
}) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [all, setAll] = useState(false);
  const many = customer.orders.length > 1;
  const visible = all ? customer.orders : customer.orders.slice(0, FIRST_ORDERS);
  const chosen = customer.orders.filter((order) => picked.has(order.id));
  const chosenDue = chosen.reduce((sum, order) => sum + order.amountDue, 0);
  const phone = phoneDigits(customer.phone);
  const icon = buttonVariants({ variant: "outline", size: "icon" });
  const toggle = (id: string, on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const allPicked = chosen.length === customer.orders.length;

  return (
    <article
      aria-label={`${customer.name}: ${formatCurrencyBRL(customer.due)} em aberto`}
      className="flex flex-col overflow-hidden rounded-2xl border bg-card shadow-xs"
    >
      <header className="flex items-start gap-3 p-4">
        <span
          aria-hidden
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary"
        >
          {initialsOf(customer.name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-base leading-tight font-bold">{customer.name}</p>
          {customer.phone && <p className="text-sm text-muted-foreground tabular-nums">{formatPhoneBR(customer.phone)}</p>}
          <p className="mt-0.5 text-xs text-muted-foreground">
            {customer.orders.length} {customer.orders.length === 1 ? "pedido" : "pedidos"} ·{" "}
            {customer.orders.length === 1 ? "há" : "o mais antigo há"}{" "}
            {formatDistanceToNowStrict(parseISO(customer.since), { locale: ptBR })}
          </p>
        </div>
        <p className="shrink-0 text-right text-xl leading-tight font-black text-primary tabular-nums">
          {formatCurrencyBRL(customer.due)}
        </p>
      </header>

      {many && (
        <div className="flex items-center justify-between gap-2 border-t bg-muted/30 px-4 py-2">
          <label className="flex cursor-pointer items-center gap-3 text-sm font-medium">
            <Checkbox
              checked={allPicked}
              indeterminate={chosen.length > 0 && !allPicked}
              onCheckedChange={(on) => setPicked(on ? new Set(customer.orders.map((order) => order.id)) : new Set())}
            />
            Selecionar todos
          </label>
          {chosen.length > 0 && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {chosen.length} de {customer.orders.length}
            </span>
          )}
        </div>
      )}

      <ul aria-label={`Pedidos de ${customer.name}`} className="flex flex-col divide-y border-t">
        {visible.map((order) => {
          const row = (
            <>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">
                  #{order.number} <span className="font-normal text-muted-foreground">· {placedAt(order.createdAt)}</span>
                </span>
                <span className="line-clamp-1 text-xs text-muted-foreground">{linesSummary(order.items)}</span>
                {order.payLaterBy?.name && (
                  <span className="block text-xs text-muted-foreground/80">
                    {order.status === "completed" ? "Entregue" : "Ainda no quadro"} · por {order.payLaterBy.name}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-sm font-semibold tabular-nums">{formatCurrencyBRL(order.amountDue)}</span>
                {order.amountPaid > 0 && (
                  <span className="block text-xs text-muted-foreground">já pagou {formatCurrencyBRL(order.amountPaid)}</span>
                )}
              </span>
            </>
          );
          return (
            <li key={order.id}>
              {many ? (
                <label
                  className={cn(
                    "flex min-h-14 cursor-pointer items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted/40",
                    picked.has(order.id) && "bg-primary/5"
                  )}
                >
                  <Checkbox
                    checked={picked.has(order.id)}
                    onCheckedChange={(on) => toggle(order.id, on)}
                    aria-label={`Pedido #${order.number}, ${formatCurrencyBRL(order.amountDue)}`}
                  />
                  {row}
                </label>
              ) : (
                <div className="flex min-h-14 items-center gap-3 px-4 py-2.5">{row}</div>
              )}
            </li>
          );
        })}
      </ul>
      {customer.orders.length > FIRST_ORDERS && (
        <Button variant="ghost" size="sm" className="mx-4 my-1 self-start" onClick={() => setAll((value) => !value)}>
          {all
            ? "Mostrar menos"
            : `Ver mais ${customer.orders.length - FIRST_ORDERS} ${customer.orders.length - FIRST_ORDERS === 1 ? "pedido" : "pedidos"}`}
        </Button>
      )}

      <footer className="mt-auto flex flex-wrap items-center gap-2 border-t p-3">
        {phone && (
          <>
            <a href={callHref(phone)} aria-label={`Ligar para ${customer.name}`} className={icon}>
              <Phone />
            </a>
            <a
              href={whatsAppHref(phone, chargeMessage(customer, storeName))}
              target="_blank"
              rel="noreferrer"
              aria-label={`Cobrar ${customer.name} no WhatsApp`}
              className={icon}
            >
              <Icons.whatsapp />
            </a>
          </>
        )}
        <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2 sm:flex-none">
          {chosen.length > 0 && !allPicked && (
            <Button variant="ghost" size="sm" onClick={() => setPicked(new Set())}>
              Limpar
            </Button>
          )}
          <Button
            className="min-w-0 flex-1 sm:flex-none"
            onClick={() => onReceive(chosen.length > 0 ? chosen : customer.orders)}
          >
            <Banknote data-icon="inline-start" />
            <span className="truncate">
              {chosen.length > 0 && !allPicked
                ? `Receber ${chosen.length} · ${formatCurrencyBRL(chosenDue)}`
                : many
                  ? `Receber tudo · ${formatCurrencyBRL(customer.due)}`
                  : `Receber · ${formatCurrencyBRL(customer.due)}`}
            </span>
          </Button>
        </div>
      </footer>
    </article>
  );
}
