import { z } from "zod";
import type { OptionGroup } from "@react-menu/contracts";

export const Schema = z
  .object({
    name: z.string().trim().min(1, "Dê um nome ao grupo, ex.: Escolha o queijo.").max(120),
    minChoices: z.number({ message: "Informe um número." }).int().min(0, "No mínimo 0.").max(20),
    maxChoices: z.number({ message: "Informe um número." }).int().min(1, "Pelo menos 1.").max(20),
    /** The same option may be picked more than once. */
    allowRepeat: z.boolean(),
    /** Price by pick order (one per pick up to the maximum); null = each option's price. */
    pickPrices: z.array(z.number().min(0)).nullable(),
    /**
     * How the pick renames the item in the kitchen and the orders: not at all,
     * in the place of a word ("Queijo"), or at the end ("(Cortado ao meio)").
     */
    nameMode: z.enum(["keep", "replace", "append"]),
    /** The word, when `nameMode` is "replace". */
    replacesInName: z.string().trim().max(40, "Use até 40 caracteres."),
    /** In display order; price null = the add-on's own price. */
    options: z
      .array(z.object({ addonId: z.string(), price: z.number().min(0).nullable() }))
      .min(1, "Escolha as opções do grupo."),
  })
  .superRefine((values, ctx) => {
    if (values.nameMode === "replace" && !values.replacesInName) {
      ctx.addIssue({ code: "custom", path: ["replacesInName"], message: "Diga a palavra do item, ex.: Queijo." });
    }
    if (values.minChoices > values.maxChoices) {
      ctx.addIssue({ code: "custom", path: ["minChoices"], message: "O mínimo não pode passar do máximo." });
    }
    const count = values.options.length;
    if (count > 0 && !values.allowRepeat && values.maxChoices > count) {
      ctx.addIssue({
        code: "custom",
        path: ["maxChoices"],
        message: `O grupo tem ${count} ${count === 1 ? "opção" : "opções"}.`,
      });
    }
  });

export type Values = z.infer<typeof Schema>;

/** The dialog's fields for a group (null: a new one). */
export const valuesOf = (group: OptionGroup | null): Values => ({
  name: group?.name ?? "",
  minChoices: group?.minChoices ?? 1,
  maxChoices: group?.maxChoices ?? 1,
  allowRepeat: group?.allowRepeat ?? false,
  pickPrices: group?.pickPrices ?? null,
  nameMode: group?.appendsToName ? "append" : group?.replacesInName ? "replace" : "keep",
  replacesInName: group?.replacesInName ?? "",
  options: group?.options?.map((option) => ({ addonId: option.id, price: option.groupPrice })) ?? [],
});

/** What the API takes: one price per pick up to the maximum (it repeats the last one). */
export function inputOf({ nameMode, ...rest }: Values) {
  return {
    ...rest,
    pickPrices: rest.pickPrices ? tiers(rest.pickPrices, rest.maxChoices) : null,
    replacesInName: nameMode === "replace" ? rest.replacesInName : null,
    appendsToName: nameMode === "append",
  };
}

/** One price per pick up to `max`: missing ones repeat the last (or 0). */
export const tiers = (prices: number[], max: number) =>
  Array.from({ length: max }, (_, index) => prices[index] ?? prices.at(-1) ?? 0);

export const ordinal = (index: number) => `${index + 1}ª escolha`;
