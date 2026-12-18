"use client";

import { useId, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react-sync";
import Image from "@/components/app/image";
import { Check, ChevronDown, Minus, Plus } from "lucide-react";
import type { PublicOptionGroup } from "@react-menu/contracts";
import { Button } from "@/components/ui/button";
import { formatCurrencyBRL } from "@/utils/string";
import { pickPrice, pickPricesLabel, pricedPicks } from "@/lib/choice-pricing";
import { cn } from "@/lib/utils";

/** ["Queijo", "Queijo", "Carne"] → ["2× Queijo", "Carne"] (first-seen order). */
function countedNames(names: string[]) {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].map(([name, count]) => (count > 1 ? `${count}× ${name}` : name));
}

/**
 * One choice group. Required groups stay open; optional ones ("Recheio
 * extra") start closed with what was picked in the header, so a long list
 * of options doesn't push the rest of the item down.
 */
export function ChoiceGroup({
  group,
  picked,
  onChoose,
  onRepeat,
}: {
  group: PublicOptionGroup;
  picked: string[];
  onChoose: (optionId: string) => void;
  /** Groups that allow repeats: one more (1) or one less (-1) of an option. */
  onRepeat: (optionId: string, delta: 1 | -1) => void;
}) {
  const required = group.minChoices > 0;
  const [open, setOpen] = useState(required);
  const panelId = useId();
  const reduceMotion = useReducedMotion();
  const single = group.maxChoices === 1;
  const full = picked.length >= group.maxChoices;
  const rule =
    group.minChoices === group.maxChoices
      ? `Escolha ${group.maxChoices}`
      : required
        ? `Escolha de ${group.minChoices} a ${group.maxChoices}`
        : `Escolha até ${group.maxChoices}`;
  // "Escolha até 3 · 1º + R$ 3,00 · a partir do 2º + R$ 5,00"
  const ruleText = [
    rule,
    group.allowRepeat && "pode repetir a mesma opção",
    group.pickPrices?.length && pickPricesLabel(group.pickPrices, group.maxChoices),
  ]
    .filter(Boolean)
    .join(" · ");
  const pickedOptions = pricedPicks(group, picked);
  const pickedPrice = pickedOptions.reduce((sum, option) => sum + option.price, 0);
  // Priced by pick order: a picked option shows what it costs as picked, the
  // others what the next pick would.
  const pickedPriceOf = new Map(pickedOptions.map((option) => [option.id, option.price]));
  const nextPrice = pickPrice(group, picked.length);
  const priceLabel = (option: (typeof group.options)[number], checked: boolean) => {
    const price = group.pickPrices?.length
      ? checked
        ? pickedPriceOf.get(option.id)!
        : (nextPrice ?? option.price)
      : option.price;
    return price ? `+ ${formatCurrencyBRL(price)}` : "Incluso";
  };
  // "Frango, Mussarela · + R$ 6,00": names once, the group's total at the end.
  const summary = pickedOptions.length
    ? `${countedNames(pickedOptions.map((option) => option.name)).join(", ")}${pickedPrice ? ` · + ${formatCurrencyBRL(pickedPrice)}` : ""}`
    : null;

  const badge = (
    <span
      className={cn(
        "shrink-0 rounded-full px-2 py-0.5 text-xs font-medium",
        required && picked.length < group.minChoices
          ? "bg-primary text-primary-foreground"
          : "bg-muted text-muted-foreground"
      )}
    >
      {required ? (picked.length >= group.minChoices ? "Pronto" : "Obrigatório") : "Opcional"}
    </span>
  );

  const options = group.allowRepeat ? (
    <div className="flex flex-col gap-2">
      {group.options.map((option) => {
        const count = picked.filter((id) => id === option.id).length;
        const blocked = !option.isAvailable;
        return (
          <div
            key={option.id}
            className={cn(
              "flex items-center gap-3 rounded-xl border p-3 transition-colors",
              count > 0 && "border-primary bg-primary/5",
              blocked && "opacity-50"
            )}
          >
            <OptionPhoto option={option} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{option.name}</span>
              {option.description && (
                <span className="block text-xs text-muted-foreground">{option.description}</span>
              )}
              <span className="block text-xs text-muted-foreground tabular-nums">
                {blocked ? "Esgotado" : priceLabel(option, false)}
              </span>
            </span>
            <div className="flex shrink-0 items-center rounded-full border">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="rounded-full"
                aria-label={`Menos ${option.name}`}
                disabled={count === 0}
                onClick={() => onRepeat(option.id, -1)}
              >
                <Minus />
              </Button>
              <span className="w-6 text-center text-sm font-semibold tabular-nums" aria-live="polite">
                {count}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="rounded-full"
                aria-label={`Mais ${option.name}`}
                disabled={blocked || full}
                onClick={() => onRepeat(option.id, 1)}
              >
                <Plus />
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  ) : (
    <div className="flex flex-col gap-2">
      {group.options.map((option) => {
        const checked = picked.includes(option.id);
        const blocked = !option.isAvailable || (!single && full && !checked);
        return (
          <label
            key={option.id}
            className={cn(
              "relative flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
              checked ? "border-primary bg-primary/5" : "hover:bg-muted/50",
              blocked && "cursor-not-allowed opacity-50"
            )}
          >
            <input
              type={single ? "radio" : "checkbox"}
              name={`group-${group.id}`}
              className="sr-only"
              checked={checked}
              disabled={blocked}
              onChange={() => onChoose(option.id)}
              onClick={() => single && checked && onChoose(option.id)}
            />
            <span
              aria-hidden
              className={cn(
                "flex size-5 shrink-0 items-center justify-center border transition-colors",
                single ? "rounded-full" : "rounded-md",
                checked && "border-primary bg-primary text-primary-foreground"
              )}
            >
              {checked && (single ? <span className="size-2 rounded-full bg-current" /> : <Check className="size-3.5" />)}
            </span>
            <OptionPhoto option={option} />
            <span className="flex-1">
              <span className="block text-sm font-medium">{option.name}</span>
              {option.description && (
                <span className="block text-xs text-muted-foreground">{option.description}</span>
              )}
            </span>
            <span className="text-sm text-muted-foreground tabular-nums">
              {!option.isAvailable ? "Esgotado" : priceLabel(option, checked)}
            </span>
          </label>
        );
      })}
    </div>
  );

  if (required) {
    return (
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-2 flex w-full items-center justify-between gap-2 text-sm font-semibold">
          <span>
            {group.name}
            <span className="block text-xs font-normal text-muted-foreground">{ruleText}</span>
          </span>
          {badge}
        </legend>
        {options}
      </fieldset>
    );
  }

  return (
    // min-w-0: a fieldset is at least as wide as its content, and a long
    // summary pushed the whole group past the dialog.
    <fieldset className="flex min-w-0 flex-col rounded-xl border">
      <legend className="sr-only">{group.name}</legend>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 rounded-xl p-3 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{group.name}</span>
          <span className={cn("block text-xs text-pretty", summary ? "font-medium text-primary" : "text-muted-foreground")}>
            {summary ?? ruleText}
          </span>
        </span>
        {badge}
        <ChevronDown
          aria-hidden
          className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-200", open && "rotate-180")}
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={panelId}
            key="options"
            initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
            animate={reduceMotion ? { opacity: 1 } : { height: "auto", opacity: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="overflow-hidden"
          >
            <div className="px-3 pb-3">{options}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </fieldset>
  );
}

/** An option's photo, when it has one (the panel uploads it): recognized at a glance. */
export function OptionPhoto({ option }: { option: { photoUrl: string | null; photoBlur?: string | null } }) {
  if (!option.photoUrl) return null;
  return (
    <span className="relative size-10 shrink-0 overflow-hidden rounded-lg bg-muted">
      <Image src={option.photoUrl} blurDataURL={option.photoBlur} alt="" fill sizes="40px" className="object-cover" />
    </span>
  );
}
