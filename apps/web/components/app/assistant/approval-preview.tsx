"use client";

import { Fragment } from "react";
import { ArrowRight, ChevronRight, CupSoda } from "lucide-react";
import type { AssistantApprovalPreview } from "@react-menu/contracts";
import { stockRows } from "./stock-entries";
import { Badge } from "@/components/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { groupRule, nameRuleLabel } from "@/lib/group-rule";
import { formatDay } from "@/lib/report-period";
import { cn } from "@/lib/utils";
import { formatCurrencyBRL } from "@/utils/string";
import { formatQuantity } from "@/utils/units";
import { DAY_NAMES } from "@/lib/opening-hours";
import {
  FieldChanges,
  HoursChange,
  ListChange,
  optionLabel,
  PriceChange,
  SaleChange,
  StockChange,
  SwitchChange,
  textChanged,
} from "./approval-changes";

type NewCategory = Extract<AssistantApprovalPreview, { kind: "create_menu_items" }>["categories"][number];

/**
 * New items by category: each category folds (a menu photo easily brings
 * 30 items); only the first opens by itself. Name and price on one line,
 * the description under it, never wider than the sheet.
 */
function NewItemsPreview({ categories }: { categories: NewCategory[] }) {
  const items = categories.reduce((sum, category) => sum + category.items.length, 0);
  const created = categories.filter((category) => category.isNew).length;
  return (
    <div className="flex flex-col">
      <p className="border-b px-3 py-2 text-xs text-muted-foreground">
        {items} {items === 1 ? "item" : "itens"} em {categories.length} {categories.length === 1 ? "categoria" : "categorias"}
        {created > 0 && ` (${created} ${created === 1 ? "nova" : "novas"})`}
      </p>
      {categories.map((category, index) => (
        <Collapsible key={category.name} defaultOpen={index === 0} className="border-b last:border-b-0">
          <CollapsibleTrigger className="group/cat flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium outline-none hover:bg-muted/50 focus-visible:bg-muted/50">
            <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[panel-open]/cat:rotate-90" />
            <span className="min-w-0 flex-1 truncate">{category.name}</span>
            {category.isNew && <Badge variant="secondary">Nova</Badge>}
            <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
              {category.items.length} {category.items.length === 1 ? "item" : "itens"}
            </span>
          </CollapsibleTrigger>
          {/* Opens and closes by height (Base UI measures it), like the Trace's steps. */}
          <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 ease-out motion-reduce:transition-none data-ending-style:h-0 data-starting-style:h-0">
            <ul className="flex flex-col divide-y border-t bg-muted/20">
              {category.items.map((item) => (
                <li key={item.name} className="flex flex-col gap-0.5 px-3 py-2 pl-9">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 text-sm font-medium break-words">{item.name}</span>
                    <span className="shrink-0 text-sm tabular-nums">{formatCurrencyBRL(item.price)}</span>
                  </span>
                  {item.description && <span className="line-clamp-2 text-xs text-muted-foreground">{item.description}</span>}
                </li>
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      ))}
    </div>
  );
}

/** What will change, read by the API from the database (before → after). */
export function ApprovalPreview({ preview }: { preview: AssistantApprovalPreview }) {
  switch (preview.kind) {
    case "update_items":
      if (preview.rows.some(textChanged)) return <FieldChanges rows={preview.rows.map((row) => ({ ...row, id: row.itemId }))} />;
      return (
        <Table className="text-xs">
          <TableHeader>
            <TableRow>
              <TableHead>Item</TableHead>
              <TableHead>Preço</TableHead>
              <TableHead>Venda</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {preview.rows.map((row) => (
              <TableRow key={row.itemId}>
                <TableCell className="max-w-36 truncate font-medium">{row.name}</TableCell>
                <TableCell>
                  <PriceChange before={row.before.price} after={row.after.price} />
                </TableCell>
                <TableCell>
                  <SaleChange before={row.before.isAvailable} after={row.after.isAvailable} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      );
    case "update_addons":
      return <FieldChanges rows={preview.rows.map((row) => ({ ...row, id: row.addonId }))} />;
    case "record_stock": {
      const rows = stockRows(preview);
      if (rows.length === 1) return <StockChange row={rows[0]} />;
      return (
        <Table className="text-xs">
          <TableHeader>
            <TableRow>
              <TableHead>Insumo</TableHead>
              <TableHead>Estoque</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.name}>
                <TableCell className="max-w-36 truncate font-medium">{row.name}</TableCell>
                <TableCell>
                  <StockChange row={row} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      );
    }
    case "store_status":
    case "pickup_time":
      return null;
    case "opening_hours":
      return (
        <ul className="flex flex-col divide-y text-xs">
          {preview.schedule && (
            <li className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
              <span className="font-medium">Seguir o horário</span>
              <SwitchChange before={preview.schedule.before} after={preview.schedule.after} />
            </li>
          )}
          {preview.days.map((row) => (
            <li key={row.day} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
              <span className="font-medium">{DAY_NAMES[row.day]}</span>
              <HoursChange before={row.before} after={row.after} />
            </li>
          ))}
        </ul>
      );
    case "settle_partner":
    case "cancel_request":
      return preview.note ? <p className="text-xs text-muted-foreground">Recado: {preview.note}</p> : null;
    case "cancel_order":
      return (
        <div className="flex justify-between gap-3 text-xs">
          <span className="min-w-0">{preview.items}</span>
          <span className="shrink-0 font-medium tabular-nums">{formatCurrencyBRL(preview.total)}</span>
        </div>
      );
    case "order_ready":
      return (
        <p className="text-xs">
          <span className="text-muted-foreground">Falta fazer:</span> {preview.items}
        </p>
      );
    case "adjust_order": {
      const { before, after } = preview;
      const rows = [
        { label: "Desconto", before: before.discount, after: after.discount, reason: preview.discountReason },
        { label: "Acréscimo", before: before.surcharge, after: after.surcharge, reason: preview.surchargeReason },
      ].filter((row) => row.before > 0 || row.after > 0);
      return (
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 text-xs">
          {rows.map((row) => (
            <Fragment key={row.label}>
              <dt className="min-w-0 text-muted-foreground">
                {row.label}
                {row.reason && <span className="break-words"> · {row.reason}</span>}
              </dt>
              <dd className="text-right">
                <PriceChange before={row.before} after={row.after} />
              </dd>
            </Fragment>
          ))}
          <dt className="border-t pt-1.5 font-medium">Total</dt>
          <dd className="border-t pt-1.5 text-right">
            <PriceChange before={before.total} after={after.total} />
          </dd>
        </dl>
      );
    }
    case "receive_pay_later":
      return (
        <ul className="flex max-h-48 flex-col gap-1.5 overflow-y-auto text-xs">
          {preview.orders.map((order) => (
            <li key={`${order.date}-${order.number}`} className="flex justify-between gap-3 tabular-nums">
              <span>
                #{order.number} <span className="text-muted-foreground">de {formatDay(order.date)}</span>
              </span>
              <span className="font-medium">{formatCurrencyBRL(order.due)}</span>
            </li>
          ))}
        </ul>
      );
    case "pay_later":
    case "receive_payment":
    case "deliver_order":
      return (
        <div className="flex flex-col gap-1.5 text-xs">
          <p>{preview.items}</p>
          {preview.extras && (
            <p className="flex items-start gap-1.5 font-medium">
              <CupSoda aria-hidden className="mt-px size-3.5 shrink-0 text-warning" />
              <span className="min-w-0">Não passa pela cozinha, confira se vai junto: {preview.extras}</span>
            </p>
          )}
        </div>
      );
    case "item_details":
      return (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
          {preview.before.name !== preview.after.name && (
            <>
              <dt className="text-muted-foreground">Nome</dt>
              <dd>
                <span className="text-muted-foreground line-through">{preview.before.name}</span> → {preview.after.name}
              </dd>
            </>
          )}
          {preview.before.description !== preview.after.description && (
            <>
              <dt className="text-muted-foreground">Descrição</dt>
              <dd className="flex flex-col gap-0.5">
                {preview.before.description && <span className="text-muted-foreground line-through">{preview.before.description}</span>}
                <span>{preview.after.description ?? "(sem descrição)"}</span>
              </dd>
            </>
          )}
        </dl>
      );
    case "create_menu_items":
      return <NewItemsPreview categories={preview.categories} />;
    case "recipes":
      return (
        <ul className="flex flex-col divide-y text-xs">
          {preview.rows.map((row) => (
            <li key={`${row.kind}:${row.id ?? row.name}`} className="flex flex-col gap-1.5 py-2 first:pt-0 last:pb-0">
              <span className="font-medium">
                {row.name}
                {row.kind === "addon" && <span className="font-normal text-muted-foreground"> · adicional</span>}
              </span>
              <span className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1">
                {row.lines.map((line) => (
                  <Fragment key={line.ingredient}>
                    <span className={cn("truncate", line.after === null ? "text-muted-foreground line-through" : "text-muted-foreground")}>
                      {line.ingredient}
                    </span>
                    <span className="flex items-center justify-end gap-1 tabular-nums">
                      {line.before === line.after ? (
                        formatQuantity(line.after!, line.unit)
                      ) : (
                        <>
                          <span className="text-muted-foreground">{line.before === null ? "novo" : formatQuantity(line.before, line.unit)}</span>
                          <ArrowRight className="size-3 text-muted-foreground" />
                          <span className="font-medium">{line.after === null ? "sai" : formatQuantity(line.after, line.unit)}</span>
                        </>
                      )}
                    </span>
                  </Fragment>
                ))}
              </span>
            </li>
          ))}
        </ul>
      );
    case "create_addons":
      return (
        <ul className="flex flex-col divide-y text-xs">
          {preview.addons.map((addon) => (
            <li key={`${addon.name}:${addon.price}`} className="flex flex-col gap-0.5 py-2 first:pt-0 last:pb-0">
              <span className="flex items-baseline justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2 font-medium break-words">
                  {addon.name}
                  {addon.existed && <Badge variant="secondary">Já existe</Badge>}
                </span>
                <span className="shrink-0 tabular-nums">{addon.price > 0 ? formatCurrencyBRL(addon.price) : "Sem custo"}</span>
              </span>
              {addon.description && <span className="text-muted-foreground">{addon.description}</span>}
            </li>
          ))}
        </ul>
      );
    case "option_group":
      return (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2 text-xs">
          {preview.before.name !== preview.after.name && (
            <>
              <dt className="text-muted-foreground">Nome</dt>
              <dd>
                <span className="text-muted-foreground line-through">{preview.before.name}</span> → {preview.after.name}
              </dd>
            </>
          )}
          <dt className="text-muted-foreground">Regra</dt>
          <dd>
            {groupRule(preview.before) === groupRule(preview.after) ? (
              groupRule(preview.after)
            ) : (
              <span className="flex flex-wrap items-center gap-1">
                <span className="text-muted-foreground line-through">{groupRule(preview.before)}</span>
                <ArrowRight className="size-3 text-muted-foreground" />
                <span className="font-medium">{groupRule(preview.after)}</span>
              </span>
            )}
          </dd>
          {(nameRuleLabel(preview.before) || nameRuleLabel(preview.after)) && (
            <>
              <dt className="text-muted-foreground">Nome do item</dt>
              <dd>
                {nameRuleLabel(preview.before) === nameRuleLabel(preview.after) ? (
                  nameRuleLabel(preview.after)
                ) : (
                  <span className="flex flex-wrap items-center gap-1">
                    <span className="text-muted-foreground line-through">{nameRuleLabel(preview.before) ?? "Não muda"}</span>
                    <ArrowRight className="size-3 text-muted-foreground" />
                    <span className="font-medium">{nameRuleLabel(preview.after) ?? "Não muda"}</span>
                  </span>
                )}
              </dd>
            </>
          )}
          <dt className="text-muted-foreground">Opções</dt>
          <dd>
            <ListChange before={preview.before.options.map(optionLabel)} after={preview.after.options.map(optionLabel)} empty="Nenhuma" />
          </dd>
        </dl>
      );
    case "new_option_group":
      return (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2 text-xs">
          <dt className="text-muted-foreground">Regra</dt>
          <dd className="font-medium">{groupRule(preview.group)}</dd>
          {nameRuleLabel(preview.group) && (
            <>
              <dt className="text-muted-foreground">Nome do item</dt>
              <dd>{nameRuleLabel(preview.group)}</dd>
            </>
          )}
          <dt className="text-muted-foreground">Opções</dt>
          <dd>
            <ListChange before={preview.group.options.map(optionLabel)} after={preview.group.options.map(optionLabel)} empty="Nenhuma" />
          </dd>
          {preview.items.length > 0 && (
            <>
              <dt className="text-muted-foreground">Itens</dt>
              <dd>{preview.items.join(", ")}</dd>
            </>
          )}
        </dl>
      );
    case "item_extras":
      return (
        <ul className="flex flex-col divide-y text-xs">
          {preview.rows.map((row) => (
            <li key={row.name} className="flex flex-col gap-1.5 py-2 first:pt-0 last:pb-0">
              <span className="font-medium">{row.name}</span>
              <span className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1">
                <span className="text-muted-foreground">Grupos</span>
                <ListChange before={row.groups.before} after={row.groups.after} empty="Nenhum" />
                {(row.addons.before.length > 0 || row.addons.after.length > 0) && (
                  <>
                    <span className="text-muted-foreground">Adicionais</span>
                    <ListChange before={row.addons.before} after={row.addons.after} empty="Nenhum" />
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      );
    case "new_promotion":
      return (
        <div className="flex flex-col gap-2 text-xs">
          {preview.categories.length > 0 && (
            <p className="text-muted-foreground">
              {preview.categories.length === 1 ? "Categoria inteira" : "Categorias inteiras"}: {preview.categories.join(", ")}
            </p>
          )}
          <ul className="flex flex-col divide-y">
            {preview.items.map((item) => (
              <li key={item.name} className="flex items-center justify-between gap-3 py-1.5 first:pt-0 last:pb-0">
                <span className="min-w-0 truncate font-medium">{item.name}</span>
                <PriceChange before={item.price} after={item.promotedPrice} />
              </li>
            ))}
          </ul>
          {preview.moreItems > 0 && <p className="text-muted-foreground">e mais {preview.moreItems} {preview.moreItems === 1 ? "item" : "itens"}</p>}
        </div>
      );
    case "new_coupon":
      return (
        <div className="flex flex-col gap-1.5 rounded-md border border-dashed border-primary/50 bg-primary/5 p-2.5 text-xs">
          <span className="font-mono text-base font-semibold tracking-wider text-primary">{preview.code}</span>
          <span className="font-medium">{preview.off}</span>
          <span className="text-muted-foreground">{preview.rules.length > 0 ? preview.rules.join(" · ") : "Sem outras regras"}</span>
          {preview.description && <span className="text-muted-foreground">{preview.description}</span>}
        </div>
      );
    case "pause_discount":
      return (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground">{preview.detail}</span>
          <span className="inline-flex items-center gap-1">
            <Badge variant={preview.paused ? "outline" : "secondary"} className={cn(preview.paused && "text-success")}>
              {preview.paused ? "Ativo" : "Pausado"}
            </Badge>
            <ArrowRight className="size-3 text-muted-foreground" />
            <Badge variant={preview.paused ? "secondary" : "outline"} className={cn(!preview.paused && "text-success")}>
              {preview.paused ? "Pausado" : "Ativo"}
            </Badge>
          </span>
        </div>
      );
    case "whatsapp_settings":
      return (
        <ul className="flex flex-col divide-y text-xs">
          {preview.rows.map((row) => (
            <li key={row.key} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{row.label}</span>
                <SwitchChange before={row.before} after={row.after} />
              </span>
              {row.note && <span className="text-warning">{row.note}</span>}
            </li>
          ))}
        </ul>
      );
  }
}
