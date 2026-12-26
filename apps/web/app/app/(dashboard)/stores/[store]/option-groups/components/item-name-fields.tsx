"use client";

import { Controller, type Control } from "react-hook-form";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { Values } from "./option-group-form";

/** "Nome do item na cozinha e nos pedidos": how the pick renames it, and the word it replaces. */
export function ItemNameFields({
  control,
  replacing,
  first,
  busy,
}: {
  control: Control<Values>;
  /** "Troca uma palavra" is chosen: its word is asked. */
  replacing: boolean;
  /** The first option's name, for the examples. */
  first: string | undefined;
  busy: boolean;
}) {
  return (
    <>
      <Controller
        name="nameMode"
        control={control}
        render={({ field }) => {
          const modes = [
            { value: "keep", title: "Não muda", description: "A escolha aparece só na lista de adicionais." },
            {
              value: "replace",
              title: "Troca uma palavra pela escolha",
              description: '"Pastel de Frango com Queijo" vira "Pastel de Frango com Catupiry".',
            },
            {
              value: "append",
              title: "Acrescenta a escolha no fim",
              description: `"Pastel de Carne" vira "Pastel de Carne (${first ?? "Cortado ao meio"})".`,
            },
          ] as const;
          return (
            <FieldSet>
              <FieldLegend variant="label">Nome do item na cozinha e nos pedidos</FieldLegend>
              <FieldDescription>O cardápio do cliente não muda.</FieldDescription>
              <RadioGroup value={field.value} onValueChange={field.onChange} disabled={busy}>
                {modes.map((mode) => (
                  <FieldLabel key={mode.value} htmlFor={`group-name-${mode.value}`}>
                    <Field orientation="horizontal">
                      <FieldContent>
                        <FieldTitle>{mode.title}</FieldTitle>
                        <FieldDescription>{mode.description}</FieldDescription>
                      </FieldContent>
                      <RadioGroupItem value={mode.value} id={`group-name-${mode.value}`} />
                    </Field>
                  </FieldLabel>
                ))}
              </RadioGroup>
            </FieldSet>
          );
        }}
      />
      {replacing && (
        <Controller
          name="replacesInName"
          control={control}
          render={({ field, fieldState }) => {
            const word = field.value.trim();
            return (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="group-replaces">Palavra do item trocada pela escolha</FieldLabel>
                <Input
                  {...field}
                  id="group-replaces"
                  placeholder="Ex.: Queijo"
                  maxLength={40}
                  aria-invalid={fieldState.invalid}
                  disabled={busy}
                />
                {word && first && (
                  <FieldDescription>
                    &quot;Pastel com {word}&quot; vira &quot;Pastel com {first}&quot;.
                  </FieldDescription>
                )}
                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
              </Field>
            );
          }}
        />
      )}
    </>
  );
}
