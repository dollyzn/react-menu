"use client";

import { useState } from "react";
import type { AssistantCostPeriod, AssistantModelPricing } from "@react-menu/contracts";
import { useLastValue } from "@/hooks/use-last-value";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatTokens, formatUsd } from "@/lib/assistant-feedback";
import { type Model } from "./assistant-model";

/**
 * Estimated cost in US$ (the providers bill in dollars): today and this month
 * per model, from the tokens used and each model's price.
 */
export function CostSection({
  today,
  month,
  names,
}: {
  today: AssistantCostPeriod;
  month: AssistantCostPeriod;
  names: Map<string, Model>;
}) {
  const nameOf = (id: string) => names.get(id)?.name ?? id.split(":").slice(1).join(":");
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-sm font-medium">Custo estimado (US$)</h3>
        <p className="text-xs text-muted-foreground">
          Pelos tokens usados e o preço de cada modelo por milhão de tokens. A fatura do provedor é a referência.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {[
          ["Hoje", today],
          ["Este mês", month],
        ].map(([label, period]) => {
          const value = period as AssistantCostPeriod;
          return (
            <div key={label as string} className="flex flex-col rounded-lg bg-muted/50 px-3 py-2">
              <span className="text-xs text-muted-foreground">{label as string}</span>
              <span className="text-lg font-semibold tabular-nums">{formatUsd(value.total)}</span>
              {value.partial && <span className="text-xs text-warning">Falta o preço de algum modelo</span>}
            </div>
          );
        })}
      </div>
      {month.models.length > 0 && (
        <div className="overflow-x-auto rounded-lg border">
          <Table className="text-xs">
            <TableHeader>
              <TableRow>
                <TableHead>Modelo (este mês)</TableHead>
                <TableHead className="text-right">Mensagens</TableHead>
                <TableHead className="text-right">Tokens</TableHead>
                <TableHead className="text-right">Custo</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {month.models.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="max-w-40 truncate">{nameOf(row.id)}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.requests}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatTokens(row.tokens.input)} / {formatTokens(row.tokens.output)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{row.cost === null ? "—" : formatUsd(row.cost)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={3}>Total</TableCell>
                <TableCell className="text-right tabular-nums">{formatUsd(month.total)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Tokens: entrada / saída (a saída inclui o raciocínio).</p>
    </section>
  );
}

/** The model's price for the estimate: the list price, or the store's own (its contract, a new price). */
export function PriceDialog({
  model: opened,
  current: openedPrice,
  busy,
  onClose,
  onSave,
}: {
  model: Model | null;
  current: { pricing: AssistantModelPricing | null; custom: boolean } | null;
  busy: boolean;
  onClose: () => void;
  onSave: (pricing: AssistantModelPricing | null) => Promise<void>;
}) {
  // What it shows while it animates closed.
  const model = useLastValue(opened);
  const current = useLastValue(openedPrice);
  const [values, setValues] = useState<Record<keyof AssistantModelPricing, string> | null>(null);
  const shown =
    values ??
    ({
      input: String(current?.pricing?.input ?? ""),
      cachedInput: String(current?.pricing?.cachedInput ?? ""),
      output: String(current?.pricing?.output ?? ""),
    } as Record<keyof AssistantModelPricing, string>);
  const parsed = Object.fromEntries(
    Object.entries(shown).map(([key, value]) => [key, Number(String(value).replace(",", "."))])
  ) as unknown as AssistantModelPricing;
  const valid = Object.values(parsed).every((value) => Number.isFinite(value) && value >= 0) && shown.input !== "" && shown.output !== "";
  const fields: [keyof AssistantModelPricing, string][] = [
    ["input", "Entrada"],
    ["cachedInput", "Entrada do cache"],
    ["output", "Saída"],
  ];
  return (
    <Dialog open={opened !== null} onOpenChange={(open) => !open && !busy && onClose()} onOpenChangeComplete={(open) => !open && setValues(null)}>
      <DialogContent className="sm:max-w-md">
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) void onSave({ ...parsed, cachedInput: shown.cachedInput === "" ? parsed.input : parsed.cachedInput });
          }}
        >
          <DialogHeader>
            <DialogTitle>Preço de {model?.name}</DialogTitle>
            <DialogDescription>
              Em US$ por milhão de tokens, como na página de preços do provedor. Só muda a estimativa do painel.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="grid grid-cols-3 gap-3">
            {fields.map(([key, label]) => (
              <Field key={key}>
                <FieldLabel htmlFor={`price-${key}`}>{label}</FieldLabel>
                <Input
                  id={`price-${key}`}
                  inputMode="decimal"
                  value={shown[key]}
                  disabled={busy}
                  onChange={(event) => setValues({ ...shown, [key]: event.target.value })}
                />
              </Field>
            ))}
          </DialogBody>
          <DialogFooter className="sm:justify-between">
            {current?.custom ? (
              <Button type="button" variant="ghost" disabled={busy} onClick={() => void onSave(null)}>
                Voltar ao preço de tabela
              </Button>
            ) : (
              <span className="hidden sm:block" />
            )}
            <Button type="submit" loading={busy} disabled={!valid}>
              Salvar preço
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
