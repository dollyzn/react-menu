"use client";

import { useState } from "react";
import type { AssistantDiscounts, AssistantOptionGroups, AssistantMenuItems } from "@react-menu/contracts";
import { DiscountStatusBadge } from "@/components/app/discounts/discount-status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { groupRule, nameRuleLabel } from "@/lib/group-rule";
import { formatCurrencyBRL } from "@/utils/string";
import { ResultCard } from "./result-card";

/** Pipo's cards about the menu: items, choice groups, promotions and coupons. */

type MenuRow = AssistantMenuItems["items"][number];

/** Why a sold-out item can't be ordered, in a few words: the ingredient that blocks the most, else the group. */
function soldOutHint(item: MenuRow) {
  const missing = item.soldOut?.missingIngredients[0];
  if (missing) return `Falta ${missing.name.toLowerCase()}`;
  const group = item.soldOut?.reasons.find((reason) => reason.kind === "group");
  if (group?.kind === "group") return `${group.group}: ${group.onSale} à venda, precisa de ${group.minChoices}`;
  return null;
}

export function MenuItemsCard({ data }: { data: AssistantMenuItems }) {
  const [all, setAll] = useState(false);
  const rows = all ? data.items : data.items.slice(0, 8);
  const paused = data.items.filter((item) => !item.isAvailable).length;
  // Cards saved before `onSale` existed read only the switch.
  const soldOut = data.items.filter((item) => item.isAvailable && item.onSale === false).length;
  const counts = [`${data.items.length} itens`, `${paused} pausados`, soldOut > 0 && `${soldOut} esgotados`].filter(Boolean).join(" · ");
  return (
    <ResultCard title="Cardápio" description={counts}>
      <Table className="text-xs">
        <TableHeader>
          <TableRow>
            <TableHead>Item</TableHead>
            <TableHead className="text-right">Preço</TableHead>
            <TableHead>Venda</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((item) => (
            <TableRow key={item.id}>
              <TableCell className="max-w-40">
                <span className="block truncate font-medium">{item.name}</span>
                <span className="block truncate text-muted-foreground">{item.category}</span>
                {item.isAvailable && item.onSale === false && soldOutHint(item) && (
                  <span className="block truncate text-destructive">{soldOutHint(item)}</span>
                )}
              </TableCell>
              <TableCell className="text-right tabular-nums">{formatCurrencyBRL(item.price)}</TableCell>
              <TableCell>
                {!item.isAvailable ? (
                  <Badge variant="secondary">Pausado</Badge>
                ) : item.onSale === false ? (
                  <Badge variant="outline" className="text-destructive">
                    Esgotado
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-success">
                    {item.stockLeft !== null ? `Restam ${item.stockLeft}` : "À venda"}
                  </Badge>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {data.items.length > 8 && (
        <Button data-share-skip variant="ghost" size="sm" className="self-start" onClick={() => setAll((value) => !value)}>
          {all ? "Mostrar menos" : `Ver todos os ${data.items.length}`}
        </Button>
      )}
    </ResultCard>
  );
}

/** The store's choice groups: rule, options and who uses each. */
export function OptionGroupsCard({ data }: { data: AssistantOptionGroups }) {
  const [all, setAll] = useState(false);
  const rows = all ? data.groups : data.groups.slice(0, 6);
  return (
    <ResultCard title="Grupos de escolha" description={`${data.groups.length} ${data.groups.length === 1 ? "grupo" : "grupos"}`}>
      <ItemGroup className="gap-2">
        {rows.map((group) => (
          <Item key={group.id} variant="outline" size="sm" className="items-start">
            <ItemContent className="min-w-0">
              <ItemTitle className="flex flex-wrap items-center gap-x-2">
                {group.name}
                <Badge variant={group.minChoices > 0 ? "secondary" : "outline"}>{groupRule(group)}</Badge>
              </ItemTitle>
              <ItemDescription className="line-clamp-none">
                {group.options.map((option) => option.name).join(", ")}
              </ItemDescription>
              {nameRuleLabel(group) && <span className="text-xs text-muted-foreground">{nameRuleLabel(group)}</span>}
              <span className="text-xs text-muted-foreground">
                {group.items.count === 0
                  ? "Nenhum item usa"
                  : `Em ${group.items.count} ${group.items.count === 1 ? "item" : "itens"}: ${group.items.names.slice(0, 4).join(", ")}${group.items.count > 4 ? "…" : ""}`}
              </span>
            </ItemContent>
          </Item>
        ))}
      </ItemGroup>
      {data.groups.length > 6 && (
        <Button data-share-skip variant="ghost" size="sm" className="self-start" onClick={() => setAll((value) => !value)}>
          {all ? "Mostrar menos" : `Ver todos os ${data.groups.length}`}
        </Button>
      )}
    </ResultCard>
  );
}

/** Promotions and coupons, the ones on first. */
export function DiscountsCard({ data }: { data: AssistantDiscounts }) {
  const on = (rows: { status: string }[]) => rows.filter((row) => row.status === "active").length;
  return (
    <ResultCard
      title="Promoções e cupons"
      description={`${on(data.promotions)} ${on(data.promotions) === 1 ? "promoção ativa" : "promoções ativas"} · ${on(data.coupons)} ${on(data.coupons) === 1 ? "cupom ativo" : "cupons ativos"}`}
    >
      {data.promotions.length === 0 && data.coupons.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhuma promoção ou cupom criado ainda.</p>
      ) : (
        <ItemGroup className="gap-1">
          {data.promotions.map((promotion) => (
            <Item key={promotion.id} variant="muted" size="xs">
              <ItemContent className="min-w-0">
                <ItemTitle className="w-full">
                  <span className="truncate">{promotion.name}</span>
                  <DiscountStatusBadge status={promotion.status} running={promotion.running} />
                </ItemTitle>
                <ItemDescription className="line-clamp-1">
                  {promotion.when} · {[...promotion.categories, ...promotion.items].join(", ")}
                </ItemDescription>
              </ItemContent>
              <span className="shrink-0 text-sm font-semibold text-primary tabular-nums">{promotion.label}</span>
            </Item>
          ))}
          {data.coupons.map((coupon) => (
            <Item key={coupon.id} variant="muted" size="xs">
              <ItemContent className="min-w-0">
                <ItemTitle className="w-full">
                  <span className="truncate font-mono tracking-wide">{coupon.code}</span>
                  <DiscountStatusBadge status={coupon.status} coupon />
                </ItemTitle>
                <ItemDescription className="line-clamp-1">{[coupon.off, ...coupon.rules].join(" · ")}</ItemDescription>
              </ItemContent>
              <div className="flex shrink-0 flex-col items-end text-xs tabular-nums">
                <span className="font-semibold">
                  {coupon.uses}
                  {coupon.usageLimit !== null && `/${coupon.usageLimit}`} {coupon.uses === 1 ? "uso" : "usos"}
                </span>
                {coupon.discountTotal > 0 && <span className="text-muted-foreground">−{formatCurrencyBRL(coupon.discountTotal)}</span>}
              </div>
            </Item>
          ))}
        </ItemGroup>
      )}
    </ResultCard>
  );
}
