"use client";

import { useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { PenLine, TriangleAlert } from "lucide-react";
import type { BulkUpdateChange } from "@react-menu/contracts";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import MoneyInput from "@/components/ui/money-input";
import { preview, toChanges, type BulkEditable } from "@/lib/bulk-pricing";
import { getErrorMessage } from "@/utils/get-error-message";
import { AVAILABILITY, DEFAULTS, PRICE_MODES, ROUNDINGS, ruleOf, Schema, UNITS, type Values } from "./bulk-edit-form";
import { BulkEditPreview } from "./bulk-edit-preview";
import { OptionSelect } from "./option-select";

interface BulkEditDialogProps {
  rows: BulkEditable[];
  noun: { singular: string; plural: string };
  /** Saves the changes; throws on failure (409 when rows changed meanwhile). */
  onApply: (changes: BulkUpdateChange[]) => Promise<{ updated: number }>;
  onDone: () => void;
  /** Add-ons may be set to R$ 0; items may not. */
  allowFree?: boolean;
}

/**
 * Bulk edit of prices and availability for the selected rows (items or
 * add-ons): set a price, raise/lower by % or R$ (with rounding), mark
 * available/sold out. Shows every new price before saving; the API applies
 * all or nothing and refuses rows that changed since they were loaded.
 */
export function BulkEditDialog({ rows, noun, onApply, onDone, allowFree = false }: BulkEditDialogProps) {
  const [open, setOpen] = useState(false);
  const [conflict, setConflict] = useState<string[]>([]);
  const form = useForm<Values>({ resolver: zodResolver(Schema), defaultValues: DEFAULTS });
  const values = useWatch({ control: form.control }) as Values;
  const busy = form.formState.isSubmitting;

  const rows_ = useMemo(
    () => preview(rows, ruleOf({ ...DEFAULTS, ...values }), values.availability ?? "keep", { allowFree }),
    [rows, values, allowFree]
  );
  const changed = rows_.filter((row) => row.changed);
  const invalid = rows_.filter((row) => row.invalid);
  const label = rows.length === 1 ? `1 ${noun.singular}` : `${rows.length} ${noun.plural}`;
  const adjusting = values.priceMode === "increase" || values.priceMode === "decrease";

  const handleOpenChange = (next: boolean) => {
    if (busy) return;
    setOpen(next);
  };

  // Fresh options once closed (not while it fades out).
  const handleOpenChangeComplete = (next: boolean) => {
    if (next) return;
    form.reset(DEFAULTS);
    setConflict([]);
  };

  const submit = async () => {
    if (invalid.length) return;
    const changes = toChanges(rows_);
    if (!changes.length) {
      toast.info("Nada muda com essas opções.");
      return;
    }
    try {
      const { updated } = await onApply(changes);
      toast.success(updated === 1 ? `1 ${noun.singular} atualizado` : `${updated} ${noun.plural} atualizados`, {
        id: "bulk-edit",
      });
      handleOpenChange(false);
      onDone();
    } catch (error) {
      const data = (error as { status?: number; data?: { code?: string; details?: { ids?: string[] } } })
        .data;
      if (data?.code === "E_STALE_ROWS") {
        // The list refetches; the preview follows the fresh values.
        setConflict(data.details?.ids ?? []);
        return;
      }
      toast.error(getErrorMessage(error, "Não foi possível salvar. Tente de novo."));
    }
  };

  const conflictNames = rows.filter((row) => conflict.includes(row.id)).map((row) => row.name);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} onOpenChangeComplete={handleOpenChangeComplete}>
      <DialogTrigger
        render={
          <Button
            size="icon"
            className="size-8"
            variant="ghost"
            aria-label="Editar selecionados"
            disabled={!rows.length}
          />
        }
      >
        <PenLine />
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Editar {label}</DialogTitle>
          <DialogDescription>Confira os valores novos na prévia antes de aplicar.</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={form.handleSubmit(submit)}>
          <DialogBody>
            <FieldGroup>
              {conflict.length > 0 && (
                <Alert variant="destructive">
                  <TriangleAlert />
                  <AlertTitle>Alguns itens mudaram enquanto você editava</AlertTitle>
                  <AlertDescription>
                    {conflictNames.length ? `${conflictNames.join(", ")}. ` : ""}
                    Nada foi salvo. A prévia já mostra os valores atuais: confira e aplique de novo.
                  </AlertDescription>
                </Alert>
              )}

              <Controller
                name="priceMode"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel>Preço</FieldLabel>
                    <OptionSelect
                      label="Como mudar o preço"
                      options={PRICE_MODES}
                      value={field.value}
                      onChange={field.onChange}
                      invalid={fieldState.invalid}
                      disabled={busy}
                    />
                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                  </Field>
                )}
              />

              {values.priceMode === "set" && (
                <Controller
                  name="setValue"
                  control={form.control}
                  render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldLabel htmlFor="bulk-set-price">Novo preço para todos</FieldLabel>
                      <MoneyInput
                        id="bulk-set-price"
                        value={field.value}
                        onChange={field.onChange}
                        disabled={busy}
                        aria-invalid={fieldState.invalid}
                      />
                      {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                    </Field>
                  )}
                />
              )}

              {adjusting && (
                <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                  <Controller
                    name="adjust"
                    control={form.control}
                    render={({ field, fieldState }) => (
                      <Field data-invalid={fieldState.invalid}>
                        <FieldLabel htmlFor="bulk-adjust">
                          {values.priceMode === "increase" ? "Aumentar em" : "Diminuir em"}
                        </FieldLabel>
                        <div className="flex gap-2">
                          <Input
                            {...field}
                            id="bulk-adjust"
                            inputMode="decimal"
                            placeholder={values.unit === "percent" ? "10" : "1,50"}
                            disabled={busy}
                            aria-invalid={fieldState.invalid}
                          />
                          <OptionSelect
                            label="Unidade"
                            className="w-20"
                            options={UNITS}
                            value={values.unit}
                            onChange={(value) => form.setValue("unit", value as Values["unit"])}
                            disabled={busy}
                          />
                        </div>
                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                      </Field>
                    )}
                  />
                  <Field>
                    <FieldLabel>Arredondar</FieldLabel>
                    <OptionSelect
                      label="Arredondar"
                      className="sm:w-48"
                      options={ROUNDINGS}
                      value={values.rounding}
                      onChange={(value) => form.setValue("rounding", value as Values["rounding"])}
                      disabled={busy}
                    />
                  </Field>
                </div>
              )}

              <Field>
                <FieldLabel>Disponibilidade</FieldLabel>
                <OptionSelect
                  label="Disponibilidade"
                  options={AVAILABILITY}
                  value={values.availability}
                  onChange={(value) => {
                    form.setValue("availability", value as Values["availability"]);
                    void form.trigger("priceMode");
                  }}
                  disabled={busy}
                />
                <FieldDescription>Esgotado some do cardápio até voltar a ficar disponível.</FieldDescription>
              </Field>

              <BulkEditPreview rows={rows_} />
              {invalid.length > 0 && (
                <p role="alert" className="text-sm text-destructive">
                  {invalid.length === 1 ? "1 preço ficaria" : `${invalid.length} preços ficariam`} zerado ou
                  negativo. Ajuste o valor.
                </p>
              )}
            </FieldGroup>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => handleOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={busy} disabled={invalid.length > 0}>
              Aplicar a {changed.length || rows.length}{" "}
              {(changed.length || rows.length) === 1 ? noun.singular : noun.plural}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
