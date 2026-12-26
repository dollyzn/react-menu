"use client";

import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import type { OptionGroup } from "@react-menu/contracts";
import { NumberStepper } from "@/components/app/number-stepper";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { pickPricesLabel } from "@/lib/choice-pricing";
import { groupRule } from "@/lib/group-rule";
import { storeListPrefetchArg } from "@/redux/api/listQueryParams";
import { useGetAddonsByStoreIdQuery } from "@/redux/features/addon/addonApi";
import {
  useCreateOptionGroupMutation,
  useUpdateOptionGroupMutation,
} from "@/redux/features/option-group/optionGroupApi";
import { getErrorMessage } from "@/utils/get-error-message";
import { ItemNameFields } from "./item-name-fields";
import { inputOf, Schema, tiers, valuesOf, type Values } from "./option-group-form";
import { OptionPricesField } from "./option-prices-field";
import { AllowRepeatField, PickPricesField } from "./pick-rule-fields";

/** Create or edit a choice group; its options are the store's add-ons. */
export function OptionGroupDialog({
  storeId,
  group,
  open,
  onOpenChange,
}: {
  storeId: string;
  /** Null to create. */
  group: OptionGroup | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { data: addonsRes } = useGetAddonsByStoreIdQuery(storeListPrefetchArg(storeId), { skip: !open });
  const addons = addonsRes?.data ?? [];
  const [create, creating] = useCreateOptionGroupMutation();
  const [update, updating] = useUpdateOptionGroupMutation();
  const busy = creating.isLoading || updating.isLoading;

  const form = useForm<Values>({
    resolver: zodResolver(Schema),
    values: valuesOf(group),
  });
  const values = useWatch({ control: form.control }) as Values;
  const byPick = Boolean(values.pickPrices);

  const close = (next: boolean) => {
    if (busy) return;
    onOpenChange(next);
  };

  const submit = async (values: Values) => {
    const data = inputOf(values);
    try {
      if (group) await update({ storeId, id: group.id, data }).unwrap();
      else await create({ storeId, data }).unwrap();
      toast.success(group ? "Grupo de escolha atualizado" : "Grupo de escolha criado");
      close(false);
    } catch (error) {
      form.setError("root", { message: getErrorMessage(error, "Não foi possível salvar o grupo.") });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      // Cleared once closed: resetting during the exit animation flickers.
      onOpenChangeComplete={(next) => {
        if (!next) form.reset();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <form noValidate onSubmit={form.handleSubmit(submit)}>
          <DialogHeader>
            <DialogTitle>{group ? "Editar grupo de escolha" : "Novo grupo de escolha"}</DialogTitle>
            <DialogDescription>
              O cliente escolhe entre as opções ao pedir, ex.: o queijo do pastel ou até 2 molhos.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <FieldGroup>
              <Controller
                name="name"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="group-name">Nome</FieldLabel>
                    <Input
                      {...field}
                      id="group-name"
                      placeholder="Ex.: Escolha o queijo"
                      aria-invalid={fieldState.invalid}
                      disabled={busy}
                    />
                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                  </Field>
                )}
              />
              <OptionPricesField control={form.control} addons={addons} group={group} byPick={byPick} busy={busy} />
              <div className="grid grid-cols-2 gap-3">
                <Controller
                  name="minChoices"
                  control={form.control}
                  render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldLabel htmlFor="group-min">Mínimo</FieldLabel>
                      <NumberStepper
                        id="group-min"
                        label="mínimo"
                        min={0}
                        max={20}
                        value={field.value}
                        onChange={field.onChange}
                        invalid={fieldState.invalid}
                        disabled={busy}
                      />
                      <FieldDescription>0 = opcional</FieldDescription>
                      {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                    </Field>
                  )}
                />
                <Controller
                  name="maxChoices"
                  control={form.control}
                  render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldLabel htmlFor="group-max">Máximo</FieldLabel>
                      <NumberStepper
                        id="group-max"
                        label="máximo"
                        min={1}
                        max={20}
                        value={field.value}
                        onChange={field.onChange}
                        invalid={fieldState.invalid}
                        disabled={busy}
                      />
                      <FieldDescription>1 = uma escolha só</FieldDescription>
                      {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                    </Field>
                  )}
                />
              </div>
              {values.maxChoices > 1 && <AllowRepeatField control={form.control} busy={busy} />}
              {values.maxChoices >= 1 && (
                <PickPricesField control={form.control} maxChoices={values.maxChoices} busy={busy} />
              )}
              <ItemNameFields
                control={form.control}
                replacing={values.nameMode === "replace"}
                first={addons.find((addon) => addon.id === values.options?.[0]?.addonId)?.name}
                busy={busy}
              />
              {Number.isFinite(values.minChoices) && Number.isFinite(values.maxChoices) && values.maxChoices >= 1 && (
                <p className="text-sm text-muted-foreground">
                  O cliente vê: <strong className="text-foreground">{groupRule(values)}</strong>
                  {byPick && values.pickPrices && (
                    <> · {pickPricesLabel(tiers(values.pickPrices, values.maxChoices), values.maxChoices)}</>
                  )}
                </p>
              )}
              {form.formState.errors.root?.message && (
                <Alert variant="destructive">
                  <AlertDescription>{form.formState.errors.root.message}</AlertDescription>
                </Alert>
              )}
            </FieldGroup>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => close(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={busy}>
              {group ? "Salvar" : "Criar grupo"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
