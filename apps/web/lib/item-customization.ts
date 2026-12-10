import type { PublicMenuItem } from "@react-menu/contracts";
import type { CartLine } from "@/redux/slices/cart";
import { pickPrice, pricedPicks } from "@/lib/choice-pricing";
import { unitsLeft } from "@/lib/stock";

/**
 * A menu item as the customer (bag) or the staff (POS ticket) put it
 * together: picks, prices and how many the stock allows. Used by
 * `ItemCustomizer` and by the POS restoring its ticket.
 */

export type CustomizedLine = Omit<CartLine, "key">;

/**
 * A line's picks that still fit the item as it is now: options still offered
 * and on sale, in their group, within its maximum (repeats only where the
 * group allows them). What no longer fits is left out, so the line can be
 * saved (a required choice gone shows as missing) instead of being stuck on
 * an option that can't be unticked.
 */
export function restorePicks(item: PublicMenuItem, addons: CustomizedLine["addons"]) {
  const addonIds = addons
    .filter((addon) => !addon.groupId && item.addons.some((offered) => offered.id === addon.id && offered.isAvailable))
    .map((addon) => addon.id);
  const choices: Record<string, string[]> = {};
  for (const addon of addons) {
    if (!addon.groupId) continue;
    const group = (item.optionGroups ?? []).find((candidate) => candidate.id === addon.groupId);
    const option = group?.options.find((candidate) => candidate.id === addon.id);
    if (!group || !option?.isAvailable) continue;
    const picked = choices[group.id] ?? [];
    if (picked.length >= group.maxChoices || (!group.allowRepeat && picked.includes(addon.id))) continue;
    choices[group.id] = [...picked, addon.id];
  }
  return { addonIds, choices };
}

/**
 * A kept line as the item is now (the POS ticket restored after a reload):
 * its picks that still fit, at today's prices (pick order included). Null
 * when it can't be sold as it is: the item is off, or a required choice is
 * gone.
 */
export function rebuildLine<L extends CustomizedLine>(item: PublicMenuItem, line: L): L | null {
  if (!item.isAvailable) return null;
  const { addonIds, choices } = restorePicks(item, line.addons);
  const groups = item.optionGroups ?? [];
  if (groups.some((group) => (choices[group.id] ?? []).length < group.minChoices)) return null;
  const addons = [
    ...groups.flatMap((group) =>
      pricedPicks(group, choices[group.id] ?? []).map((option) => ({
        id: option.id,
        name: option.name,
        price: option.price,
        groupId: group.id,
        groupName: group.name,
      }))
    ),
    ...item.addons
      .filter((addon) => addonIds.includes(addon.id))
      .map((addon) => ({ id: addon.id, name: addon.name, price: addon.price })),
  ];
  return { ...line, name: item.name, unitPrice: item.price, addons };
}

/**
 * A line at today's prices, picks untouched (the POS ticket when a
 * promotion starts or ends): the item's price, each pick at its group's
 * price in the order chosen, free add-ons at theirs. An option no longer
 * offered keeps its old price: sending says what changed, never this.
 */
export function repriceLine<L extends CustomizedLine>(item: PublicMenuItem, line: L): L {
  const groups = item.optionGroups ?? [];
  const picksSeen = new Map<string, number>();
  const addons = line.addons.map((addon) => {
    if (addon.groupId) {
      const group = groups.find((candidate) => candidate.id === addon.groupId);
      const option = group?.options.find((candidate) => candidate.id === addon.id);
      const index = picksSeen.get(addon.groupId) ?? 0;
      picksSeen.set(addon.groupId, index + 1);
      if (!group || !option) return addon;
      return { ...addon, price: pickPrice(group, index) ?? option.price };
    }
    const offered = item.addons.find((candidate) => candidate.id === addon.id);
    return offered ? { ...addon, price: offered.price } : addon;
  });
  return { ...line, unitPrice: item.price, addons };
}

/**
 * How many units of the line the stock allows, and what to tell when it
 * stops the counter: the item and every chosen add-on with a recipe (the
 * same add-on picked in two groups uses two per unit). The 50-per-line cap
 * (`max`) says nothing: the counter just stops there.
 */
export function quantityLimit({
  itemStockLeft,
  alreadyChosen,
  selected,
  quantity,
  max,
}: {
  itemStockLeft: number | null;
  /** Units of this item already in the bag/ticket. */
  alreadyChosen: number;
  selected: { id: string; name: string; stockLeft: number | null }[];
  quantity: number;
  max: number;
}) {
  const left = unitsLeft(itemStockLeft, alreadyChosen);
  const perUnit = new Map<string, { name: string; stockLeft: number | null; count: number }>();
  for (const addon of selected) {
    const entry = perUnit.get(addon.id);
    if (entry) entry.count += 1;
    else perUnit.set(addon.id, { name: addon.name, stockLeft: addon.stockLeft, count: 1 });
  }
  const limits = [
    { name: null as string | null, units: left },
    ...[...perUnit.values()].map((use) => ({
      name: use.name,
      units: use.stockLeft === null ? null : Math.floor(use.stockLeft / use.count),
    })),
  ].filter((limit): limit is { name: string | null; units: number } => limit.units !== null);
  const binding = limits.reduce<(typeof limits)[number] | null>(
    (lowest, limit) => (lowest === null || limit.units < lowest.units ? limit : lowest),
    null
  );
  const maxQuantity = Math.min(max, binding?.units ?? max);
  // The stock (not the per-line cap) stops the counter: say so, or the
  // "+" just seems broken (6 left, the customer wants 7).
  const atStockLimit = binding !== null && binding.units <= max && quantity >= maxQuantity;
  const limitMessage =
    maxQuantity < 1
      ? alreadyChosen > 0
        ? "Você já pegou todas as unidades disponíveis"
        : binding?.name
          ? `${binding.name} acabou agora`
          : "Acabou agora"
      : atStockLimit
        ? binding?.name
          ? `Só dá para ${maxQuantity} com ${binding.name} agora`
          : alreadyChosen > 0
            ? `Com o que já está no pedido, dá para mais ${maxQuantity}`
            : `Só temos ${maxQuantity} ${maxQuantity === 1 ? "disponível" : "disponíveis"} agora`
        : null;
  return { left, maxQuantity, limitMessage };
}
