import { z } from "zod";
import { MAX_PRICE, type PriceRule } from "@/lib/bulk-pricing";

export const PRICE_MODES = [
  { value: "keep", label: "Manter os preços" },
  { value: "set", label: "Definir um preço" },
  { value: "increase", label: "Aumentar" },
  { value: "decrease", label: "Diminuir" },
];
export const UNITS = [
  { value: "percent", label: "%" },
  { value: "amount", label: "R$" },
];
export const ROUNDINGS = [
  { value: "none", label: "Não arredondar" },
  { value: "90", label: "Terminar em ,90" },
  { value: "050", label: "Múltiplo de R$ 0,50" },
];
export const AVAILABILITY = [
  { value: "keep", label: "Manter como está" },
  { value: "available", label: "Disponível" },
  { value: "unavailable", label: "Esgotado" },
];

const parseAmount = (text: string) => Number(text.replace(",", ".")) || 0;

export const Schema = z
  .object({
    priceMode: z.enum(["keep", "set", "increase", "decrease"]),
    setValue: z.number(),
    adjust: z.string(),
    unit: z.enum(["percent", "amount"]),
    rounding: z.enum(["none", "90", "050"]),
    availability: z.enum(["keep", "available", "unavailable"]),
  })
  .superRefine((values, ctx) => {
    if (values.priceMode === "keep" && values.availability === "keep") {
      ctx.addIssue({ code: "custom", path: ["priceMode"], message: "Escolha o que mudar: preço, disponibilidade ou os dois." });
    }
    if (values.priceMode === "set" && !(values.setValue > 0 && values.setValue <= MAX_PRICE)) {
      ctx.addIssue({ code: "custom", path: ["setValue"], message: "Informe o novo preço." });
    }
    if (values.priceMode === "increase" || values.priceMode === "decrease") {
      const amount = parseAmount(values.adjust);
      if (!(amount > 0)) {
        ctx.addIssue({ code: "custom", path: ["adjust"], message: "Informe quanto mudar." });
      } else if (values.priceMode === "decrease" && values.unit === "percent" && amount >= 100) {
        ctx.addIssue({ code: "custom", path: ["adjust"], message: "Para diminuir, use menos de 100%." });
      }
    }
  });

export type Values = z.infer<typeof Schema>;

export const DEFAULTS: Values = {
  priceMode: "keep",
  setValue: 0,
  adjust: "",
  unit: "percent",
  rounding: "none",
  availability: "keep",
};

/** The price rule the fields describe. */
export function ruleOf(values: Values): PriceRule {
  if (values.priceMode === "keep") return { mode: "keep" };
  if (values.priceMode === "set") return { mode: "set", value: values.setValue };
  return {
    mode: values.priceMode,
    unit: values.unit,
    value: parseAmount(values.adjust),
    rounding: values.rounding,
  };
}
