"use client";

import { useState } from "react";
import type { AssistantStockForecast, AssistantStockStatus, AssistantRecipes } from "@react-menu/contracts";
import { IngredientBadge } from "@/components/app/ingredient-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatQuantity } from "@/utils/units";
import { period, ResultCard } from "./result-card";

/** Pipo's cards about stock: the forecast and the recipes. */

const STOCK: Record<AssistantStockStatus, { label: string; variant: "destructive" | "secondary" | "outline"; className?: string }> = {
  out: { label: "Acabou", variant: "destructive" },
  short: { label: "Não dá", variant: "destructive" },
  low: { label: "Abaixo do mínimo", variant: "secondary", className: "bg-warning/10 text-warning" },
  ok: { label: "Ok", variant: "outline", className: "text-success" },
};

export function StockCard({ data }: { data: AssistantStockForecast }) {
  const [all, setAll] = useState(false);
  if (!data.enabled) {
    return (
      <ResultCard title="Estoque" description="A loja não controla estoque: ligue em Loja › Funcionamento.">
        <span className="sr-only">Sem dados</span>
      </ResultCard>
    );
  }
  const attention = data.ingredients.filter((row) => row.status !== "ok");
  const rows = all || attention.length === 0 ? data.ingredients : attention;
  return (
    <ResultCard
      title={`Estoque para ${data.days === 1 ? "1 dia" : `${data.days} dias`}`}
      description={
        data.base.consumed === false
          ? `Nada foi consumido em ${period(data.base.from, data.base.to)}: a coluna "Precisa" não diz nada`
          : `Consumo como em ${period(data.base.from, data.base.to)} · ${attention.length} de ${data.ingredients.length} insumos pedem atenção`
      }
    >
      <Table className="text-xs">
        <TableHeader>
          <TableRow>
            <TableHead>Insumo</TableHead>
            <TableHead className="text-right">Tem</TableHead>
            <TableHead className="text-right">Precisa</TableHead>
            <TableHead>Situação</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell className="max-w-32 font-medium">
                <span className="flex min-w-0 items-center gap-1.5">
                  <IngredientBadge badge={row.badge} size="xs" />
                  <span className="truncate">{row.name}</span>
                </span>
              </TableCell>
              <TableCell className="text-right tabular-nums">{formatQuantity(row.stock, row.unit)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatQuantity(row.need, row.unit)}</TableCell>
              <TableCell>
                <Badge variant={STOCK[row.status].variant} className={STOCK[row.status].className}>
                  {STOCK[row.status].label}
                </Badge>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {attention.length > 0 && attention.length < data.ingredients.length && (
        <Button data-share-skip variant="ghost" size="sm" className="self-start" onClick={() => setAll((value) => !value)}>
          {all ? "Só os que pedem atenção" : `Ver todos os ${data.ingredients.length}`}
        </Button>
      )}
    </ResultCard>
  );
}

/** Recipes: what one unit of each item or add-on takes, ingredient by ingredient. */
export function RecipesCard({ data }: { data: AssistantRecipes }) {
  const [all, setAll] = useState(false);
  const rows = all ? data.recipes : data.recipes.slice(0, 6);
  const count = data.total > data.recipes.length ? `${data.recipes.length} de ${data.total}` : `${data.total}`;
  return (
    <ResultCard title="Receitas" description={`${count} ${data.total === 1 ? "item ou adicional" : "itens e adicionais"} · por unidade`}>
      <ItemGroup className="gap-2">
        {rows.map((recipe) => (
          <Item key={`${recipe.kind}:${recipe.id}`} variant="outline" size="sm" className="items-start">
            <ItemContent className="min-w-0">
              <ItemTitle className="flex flex-wrap items-center gap-x-2">
                {recipe.name}
                <Badge variant="outline">{recipe.kind === "item" ? (recipe.category ?? "Item") : "Adicional"}</Badge>
              </ItemTitle>
              {recipe.lines.length === 0 ? (
                <ItemDescription>Sem receita: não baixa estoque.</ItemDescription>
              ) : (
                <ul className="flex flex-col gap-0.5 text-xs">
                  {recipe.lines.map((line) => (
                    <li key={line.ingredientId} className="flex justify-between gap-3">
                      <span className="min-w-0 truncate text-muted-foreground">{line.ingredient}</span>
                      <span className="shrink-0 tabular-nums">{formatQuantity(line.quantity, line.unit)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </ItemContent>
          </Item>
        ))}
      </ItemGroup>
      {data.recipes.length > 6 && (
        <Button data-share-skip variant="ghost" size="sm" className="self-start" onClick={() => setAll((value) => !value)}>
          {all ? "Mostrar menos" : `Ver todos os ${data.recipes.length}`}
        </Button>
      )}
    </ResultCard>
  );
}
