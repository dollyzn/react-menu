"use client";

import { useState } from "react";
import { motion } from "motion/react-sync";
import Image from "@/components/app/image";
import { Check, Minus, Plus, TriangleAlert } from "lucide-react";
import type { PublicMenuItem } from "@react-menu/contracts";
import { AnimatedPrice } from "@/components/app/animated-price";
import { itemPromotion, PromoBadge, PromoPrice } from "@/components/app/discounts/promo-price";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { formatCurrencyBRL } from "@/utils/string";
import { pricedPicks } from "@/lib/choice-pricing";
import { cn } from "@/lib/utils";
import { stockHint } from "@/lib/stock";
import { quantityLimit, restorePicks, type CustomizedLine } from "@/lib/item-customization";
import { ChoiceGroup, OptionPhoto } from "./choice-group";

/** The API accepts up to 50 units per line. */
const MAX_QUANTITY = 50;

const NOTES_MAX = 200;

/**
 * Add-ons, notes and quantity for one menu item. Shared by the customer menu
 * (adds to the bag) and the POS (adds to the ticket).
 */
export function ItemCustomizer({
  item,
  ctaLabel,
  disabled,
  alreadyChosen = 0,
  initial,
  onAdd,
}: {
  item: PublicMenuItem;
  ctaLabel: string;
  disabled?: boolean;
  /** Units of this item already in the bag/ticket (they count against the stock). */
  alreadyChosen?: number;
  /** A line being edited (the POS ticket): its picks, notes and quantity. */
  initial?: CustomizedLine;
  onAdd: (line: CustomizedLine) => void;
}) {
  // A line being edited: its picks that still fit the item as it is now.
  const [restored] = useState(() => restorePicks(item, initial?.addons ?? []));
  const [addonIds, setAddonIds] = useState<string[]>(restored.addonIds);
  /** Choices per group (option ids), in the order picked (it sets their price). */
  const [choices, setChoices] = useState<Record<string, string[]>>(restored.choices);
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [quantity, setQuantity] = useState(Math.min(initial?.quantity ?? 1, MAX_QUANTITY));

  const groups = item.optionGroups ?? [];
  // A pick carries its group: the price there and "Recheio extra: Carne".
  // In the order chosen: groups priced by pick order charge the 1st pick
  // its price, the 2nd the next…
  const chosenOptions = groups.flatMap((group) =>
    pricedPicks(group, choices[group.id] ?? []).map((option) => ({
      ...option,
      groupId: group.id,
      groupName: group.name,
    }))
  );
  const missing = groups.filter((group) => (choices[group.id] ?? []).length < group.minChoices);
  const choose = (groupId: string, optionId: string, max: number) =>
    setChoices((current) => {
      const picked = current[groupId] ?? [];
      if (max === 1) return { ...current, [groupId]: picked.includes(optionId) ? [] : [optionId] };
      if (picked.includes(optionId)) return { ...current, [groupId]: picked.filter((id) => id !== optionId) };
      return picked.length >= max ? current : { ...current, [groupId]: [...picked, optionId] };
    });

  // Groups that allow repeats count each option (−/+): "Queijo" twice.
  const repeat = (groupId: string, optionId: string, delta: 1 | -1, max: number) =>
    setChoices((current) => {
      const picked = current[groupId] ?? [];
      if (delta > 0) return picked.length >= max ? current : { ...current, [groupId]: [...picked, optionId] };
      const at = picked.lastIndexOf(optionId);
      return at === -1 ? current : { ...current, [groupId]: picked.filter((_, index) => index !== at) };
    });

  // Group choices are add-ons too: price, stock and the order line.
  const selected = [
    ...chosenOptions,
    ...item.addons
      .filter((addon) => addonIds.includes(addon.id))
      .map((addon) => ({ ...addon, groupId: undefined, groupName: null })),
  ];
  // The stock caps the quantity (the API refuses more anyway).
  const { left, maxQuantity, limitMessage } = quantityLimit({
    itemStockLeft: item.stockLeft,
    alreadyChosen,
    selected,
    quantity,
    max: MAX_QUANTITY,
  });
  const [nudge, setNudge] = useState(0);
  // Required choices first: until they're made the item can't be added.
  const hint = missing.length
    ? `Escolha: ${missing.map((group) => group.name).join(", ")}`
    : (limitMessage ?? stockHint(left));
  const total = (item.price + selected.reduce((sum, addon) => sum + addon.price, 0)) * quantity;

  const toggle = (id: string) =>
    setAddonIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id]
    );

  const add = () =>
    onAdd({
      itemId: item.id,
      name: item.name,
      photoUrl: item.photoUrl,
      photoBlur: item.photoBlur,
      unitPrice: item.price,
      addons: selected.map(({ id, name, price, groupId, groupName }) =>
        groupId ? { id, name, price, groupId, groupName } : { id, name, price }
      ),
      notes: notes.trim(),
      quantity,
    });

  return (
    <div className="flex flex-col">
      {item.photoUrl && (
        <div className="relative aspect-16/10 w-full overflow-hidden bg-muted sm:rounded-t-xl">
          <Image
            src={item.photoUrl}
            blurDataURL={item.photoBlur}
            alt={item.name}
            fill
            sizes="(max-width: 640px) 100vw, 448px"
            loading="eager"
            className="object-cover"
          />
        </div>
      )}

      <div className="flex flex-col gap-5 p-4">
        <div className="flex flex-col gap-1">
          <h2 className={cn("text-xl font-bold text-balance", !item.photoUrl && "pr-10")}>{item.name}</h2>
          {item.description && <p className="text-sm text-muted-foreground">{item.description}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <PromoPrice price={item.price} listPrice={item.listPrice} priceClassName="text-lg font-semibold text-primary" />
            {itemPromotion(item) && <PromoBadge promotion={itemPromotion(item)!} />}
          </div>
          {itemPromotion(item) && <p className="text-xs text-muted-foreground">{itemPromotion(item)!.name}</p>}
        </div>

        {groups.map((group) => (
          <ChoiceGroup
            key={group.id}
            group={group}
            picked={choices[group.id] ?? []}
            onChoose={(optionId) => choose(group.id, optionId, group.maxChoices)}
            onRepeat={(optionId, delta) => repeat(group.id, optionId, delta, group.maxChoices)}
          />
        ))}

        {item.addons.length > 0 && (
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className="mb-2 flex w-full items-center justify-between text-sm font-semibold">
              Adicionais
              <span className="text-xs font-normal text-muted-foreground">Opcional</span>
            </legend>
            {item.addons.map((addon) => {
              const checked = addonIds.includes(addon.id);
              return (
                <label
                  key={addon.id}
                  className={cn(
                    "relative flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
                    checked ? "border-primary bg-primary/5" : "hover:bg-muted/50",
                    !addon.isAvailable && "cursor-not-allowed opacity-50"
                  )}
                >
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={checked}
                    disabled={!addon.isAvailable}
                    onChange={() => toggle(addon.id)}
                  />
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-md border transition-colors",
                      checked && "border-primary bg-primary text-primary-foreground"
                    )}
                  >
                    {checked && <Check className="size-3.5" />}
                  </span>
                  <OptionPhoto option={addon} />
                  <span className="flex-1">
                    <span className="block text-sm font-medium">{addon.name}</span>
                    {addon.description && (
                      <span className="block text-xs text-muted-foreground">{addon.description}</span>
                    )}
                  </span>
                  <span className="text-sm font-medium tabular-nums">
                    {addon.isAvailable ? `+ ${formatCurrencyBRL(addon.price)}` : "Esgotado"}
                  </span>
                </label>
              );
            })}
          </fieldset>
        )}

        <div className="flex flex-col gap-2">
          <label htmlFor="item-notes" className="flex items-center justify-between text-sm font-semibold">
            Alguma observação?
            <span className="text-xs font-normal text-muted-foreground tabular-nums">
              {notes.length}/{NOTES_MAX}
            </span>
          </label>
          <Textarea
            id="item-notes"
            value={notes}
            maxLength={NOTES_MAX}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Ex.: bem passado, sem orégano…"
            rows={2}
          />
        </div>
      </div>

      {/* overflow-x-clip: the message's shake must not scroll the window sideways. */}
      {/* Pinned only with room: with the keyboard open it would cover the notes. */}
      <div className="overflow-x-clip border-t bg-background/95 backdrop-blur tall:sticky tall:bottom-0">
        {hint && (
          <motion.p
            key={nudge}
            role="status"
            animate={nudge ? { x: [0, -6, 6, -4, 4, 0] } : undefined}
            transition={{ duration: 0.35 }}
            className="flex items-start gap-1.5 px-4 pt-3 text-sm font-medium text-warning"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 break-words">{hint}</span>
          </motion.p>
        )}
        <div className="flex items-center gap-3 p-4">
          <div className="flex items-center rounded-full border">
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              aria-label="Diminuir quantidade"
              disabled={quantity <= 1}
              onClick={() => setQuantity((q) => q - 1)}
            >
              <Minus />
            </Button>
            <span className="w-8 text-center font-semibold tabular-nums" aria-live="polite">
              {quantity}
            </span>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Aumentar quantidade"
              // At the stock limit it stays clickable and points at the message.
              aria-disabled={quantity >= maxQuantity}
              disabled={quantity >= MAX_QUANTITY}
              className={cn("rounded-full", quantity >= maxQuantity && "opacity-50")}
              onClick={() => (quantity >= maxQuantity ? setNudge((n) => n + 1) : setQuantity((q) => q + 1))}
            >
              <Plus />
            </Button>
          </div>
          <Button
            size="lg"
            className="h-11 flex-1 justify-between rounded-full px-5"
            disabled={disabled || missing.length > 0 || maxQuantity < 1 || quantity > maxQuantity}
            onClick={add}
          >
            {ctaLabel}
            <AnimatedPrice value={total} className="font-semibold" />
          </Button>
        </div>
      </div>
    </div>
  );
}
