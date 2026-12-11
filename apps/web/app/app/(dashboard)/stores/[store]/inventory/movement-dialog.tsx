"use client";

import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { Minus, Plus } from "lucide-react";
import type { Ingredient } from "@react-menu/contracts";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useRecordStockMovementMutation } from "@/redux/features/inventory/inventoryApi";
import { formatQuantity } from "@/utils/units";
import { cn } from "@/lib/utils";
import { useLastValue } from "@/hooks/use-last-value";

export type MovementKind = "purchase" | "waste" | "adjustment";

const COPY: Record<MovementKind, { title: string; label: string; hint: string; cta: string }> = {
  purchase: {
    title: "Registrar entrada",
    label: "Quantidade que chegou",
    hint: "Somada ao estoque atual.",
    cta: "Somar ao estoque",
  },
  waste: {
    title: "Registrar perda",
    label: "Quantidade perdida",
    hint: "Descontada do estoque (vencido, queimado, caiu no chão…).",
    cta: "Descontar do estoque",
  },
  adjustment: {
    title: "Contagem de estoque",
    label: "Quantidade contada agora",
    hint: "Substitui o estoque atual; a diferença fica registrada.",
    cta: "Salvar contagem",
  },
};

/** One-tap amounts for things counted in units (eggs, dough sheets…). */
const QUICK: Record<MovementKind, number[]> = {
  adjustment: [0, 1, 2, 3, 5, 10],
  purchase: [1, 6, 12, 30],
  waste: [1, 2, 3],
};

/** A quantity typed with a comma ("2,5"); NaN while it isn't one. */
const toQuantity = (text: string) => (text.trim() === "" ? Number.NaN : Number(text.replace(",", ".")));

/** What the entry may be: a count of zero counts, a purchase or a waste is of something, a waste up to the stock. */
function movementSchema(kind: MovementKind, ingredient: Ingredient | null) {
  return z.object({
    quantity: z.string().superRefine((text, ctx) => {
      const value = toQuantity(text);
      if (!Number.isFinite(value) || value < 0 || (kind !== "adjustment" && value === 0)) {
        ctx.addIssue({ code: "custom", message: "Informe a quantidade." });
      } else if (kind === "waste" && ingredient && value > ingredient.stockQuantity + 1e-9) {
        ctx.addIssue({
          code: "custom",
          message: `Só há ${formatQuantity(Math.max(0, ingredient.stockQuantity), ingredient.unit)} em estoque. Se o estoque está errado, faça uma contagem.`,
        });
      }
    }),
    note: z.string().max(500, "No máximo 500 caracteres."),
  });
}
type MovementValues = z.infer<ReturnType<typeof movementSchema>>;

interface MovementDialogProps {
  storeId: string;
  ingredient: Ingredient | null;
  kind: MovementKind;
  onOpenChange: (open: boolean) => void;
}

export function MovementDialog({ storeId, ingredient: current, kind, onOpenChange }: MovementDialogProps) {
  // Keeps the ingredient on screen while the dialog animates closed.
  const ingredient = useLastValue(current);
  const [record, { isLoading }] = useRecordStockMovementMutation();
  const form = useForm<MovementValues>({
    resolver: zodResolver(movementSchema(kind, ingredient)),
    defaultValues: { quantity: "", note: "" },
    mode: "onChange",
  });
  const quantity = useWatch({ control: form.control, name: "quantity" });
  const copy = COPY[kind];
  const value = toQuantity(quantity);
  const typed = Number.isFinite(value) && value >= 0;
  const units = ingredient?.unit === "un";
  const after =
    ingredient && typed
      ? kind === "adjustment"
        ? value
        : ingredient.stockQuantity + (kind === "purchase" ? value : -value)
      : null;
  const setQuantity = (next: number) =>
    form.setValue("quantity", String(next).replace(".", ","), { shouldValidate: true, shouldDirty: true });
  const step = (delta: number) => setQuantity(Math.max(0, (typed ? value : 0) + delta));

  // Cleared once it's gone, not while it fades out.
  const clear = (open: boolean) => {
    if (!open) form.reset({ quantity: "", note: "" });
  };

  const submit = async (values: MovementValues) => {
    if (!ingredient) return;
    const updated = await record({
      storeId,
      id: ingredient.id,
      data: { type: kind, quantity: toQuantity(values.quantity), note: values.note.trim() || undefined },
    }).unwrap();
    toast.success(`${ingredient.name}: ${formatQuantity(updated.stockQuantity, updated.unit)} em estoque`);
    onOpenChange(false);
  };

  return (
    <Dialog open={Boolean(current)} onOpenChange={onOpenChange} onOpenChangeComplete={clear}>
      <DialogContent>
        <form onSubmit={form.handleSubmit(submit)}>
          <DialogHeader>
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription>
              {ingredient?.name} · atual: {ingredient && formatQuantity(ingredient.stockQuantity, ingredient.unit)}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <FieldGroup>
              <Controller
                name="quantity"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid && fieldState.isDirty}>
                    <FieldLabel htmlFor="movement-quantity">
                      {copy.label} ({ingredient?.unit})
                    </FieldLabel>
                    <div className="flex gap-2">
                      {units && (
                        <Button type="button" variant="outline" size="icon" aria-label="Menos 1" onClick={() => step(-1)}>
                          <Minus />
                        </Button>
                      )}
                      <Input
                        {...field}
                        id="movement-quantity"
                        inputMode="decimal"
                        autoFocus
                        placeholder="0"
                        aria-invalid={fieldState.invalid && fieldState.isDirty}
                        className={cn(units && "text-center text-lg font-semibold tabular-nums")}
                      />
                      {units && (
                        <Button type="button" variant="outline" size="icon" aria-label="Mais 1" onClick={() => step(1)}>
                          <Plus />
                        </Button>
                      )}
                    </div>
                    {units && (
                      <div role="group" aria-label="Valores rápidos" className="flex flex-wrap gap-1.5">
                        {QUICK[kind].map((amount) => (
                          <Button
                            key={amount}
                            type="button"
                            size="sm"
                            variant={quantity === String(amount) ? "default" : "secondary"}
                            className="min-w-10 tabular-nums"
                            onClick={() => setQuantity(amount)}
                          >
                            {amount}
                          </Button>
                        ))}
                      </div>
                    )}
                    <FieldDescription>
                      {copy.hint}
                      {after !== null && ingredient && after >= 0 && (
                        <>
                          {" "}
                          Fica: <strong>{formatQuantity(after, ingredient.unit)}</strong>.
                        </>
                      )}
                    </FieldDescription>
                    {fieldState.invalid && fieldState.isDirty && <FieldError errors={[fieldState.error]} />}
                  </Field>
                )}
              />
              <Controller
                name="note"
                control={form.control}
                render={({ field }) => (
                  <Field>
                    <FieldLabel htmlFor="movement-note">Observação (opcional)</FieldLabel>
                    <Textarea {...field} id="movement-note" rows={2} maxLength={500} />
                  </Field>
                )}
              />
            </FieldGroup>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={!form.formState.isValid} loading={isLoading}>
              {copy.cta}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
