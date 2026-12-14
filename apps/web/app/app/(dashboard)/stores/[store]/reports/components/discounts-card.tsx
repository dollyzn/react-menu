"use client";

import Link from "next/link";
import { BadgePercent, CirclePlus, Hand, TicketPercent } from "lucide-react";
import type { SalesReport } from "@react-menu/contracts";
import { RankedList } from "@/components/app/ranked-list";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrencyBRL } from "@/utils/string";

const orders = (count: number) => (count === 1 ? "1 pedido" : `${count} pedidos`);

/**
 * What the period gave away (ADR 0029): coupons, discounts by hand and
 * promotions, with the coupons and promotions that gave the most; and,
 * apart, what was added by hand ("Acréscimos": packaging, a service fee).
 */
export function DiscountsCard({
  storeId,
  discounts,
  ask,
}: {
  storeId: string;
  discounts: SalesReport["discounts"];
  /** "Perguntar ao Pipo" about the period's discounts. */
  ask?: React.ReactNode;
}) {
  const split = [
    { key: "promotions", label: "Promoções", icon: BadgePercent, value: discounts.promotions },
    { key: "coupon", label: "Cupons", icon: TicketPercent, value: discounts.coupon },
    { key: "manual", label: "Na mão", icon: Hand, value: discounts.manual },
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Descontos</CardTitle>
        <CardDescription>
          {discounts.total > 0
            ? `${formatCurrencyBRL(discounts.total)} em ${orders(discounts.orders)} com desconto`
            : "Nenhum desconto no período"}
        </CardDescription>
        <CardAction className="flex items-center gap-1">
          {ask}
          <Link href={`/app/stores/${storeId}/promotions`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            Promoções e cupons
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <dl className="grid grid-cols-3 gap-2">
          {split.map(({ key, label, icon: Icon, value }) => (
            <div key={key} className="flex flex-col gap-1 rounded-xl bg-muted/50 p-3">
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Icon aria-hidden className="size-3.5" /> {label}
              </dt>
              <dd className="text-sm font-semibold tabular-nums sm:text-base">{formatCurrencyBRL(value)}</dd>
            </div>
          ))}
        </dl>
        {discounts.surcharges.total > 0 && (
          <p className="-mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
            <CirclePlus aria-hidden className="size-3.5" />
            Acréscimos:{" "}
            <span className="font-semibold text-foreground tabular-nums">
              +{formatCurrencyBRL(discounts.surcharges.total)}
            </span>{" "}
            em {orders(discounts.surcharges.orders)}
          </p>
        )}
        <div className="grid gap-5 md:grid-cols-2">
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Cupons mais usados</h3>
            <RankedList
              rows={discounts.byCoupon.map((row) => ({
                key: row.code,
                label: <span className="font-mono tracking-wider">{row.code}</span>,
                amount: row.discount,
                value: formatCurrencyBRL(row.discount),
                detail: orders(row.orders),
              }))}
              limit={5}
              label="Desconto por cupom"
              empty="Nenhum cupom usado."
            />
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Promoções</h3>
            <RankedList
              rows={discounts.byPromotion.map((row) => ({
                key: row.name,
                label: row.name,
                amount: row.discount,
                value: formatCurrencyBRL(row.discount),
                detail: `${row.units} un`,
              }))}
              limit={5}
              label="Desconto por promoção"
              empty="Nenhuma venda em promoção."
            />
          </section>
        </div>
      </CardContent>
    </Card>
  );
}
