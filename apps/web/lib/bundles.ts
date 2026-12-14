import type { MenuBundle } from "@react-menu/contracts";

/**
 * "Leve N, pague M" (ADR 0029) as the bag and the POS show it. Mirrors the
 * API's `applyBundles` (`#discounts/promotions`), which prices the order:
 * each running bundle counts the units of the items it covers, in any line,
 * and of every N the N − M cheapest go free (the item's list price; add-ons
 * are still paid). A bundle takes its lines only when it gives more than
 * their price promotions (they give way: the lines go at the list price);
 * bundles go from the one that gives the most, and a line belongs to one.
 */

export type BundleLine = {
  /** The item's price before any promotion. */
  listPrice: number;
  /** One unit as sold now (a price promotion may have lowered it). */
  unitPrice: number;
  quantity: number;
  /** The bundles running on the item (`PublicMenuItem.bundles`). */
  bundles: MenuBundle[];
};

export type BundleResult = { bundle: MenuBundle; discount: number } | null;

const cents = (value: number) => Math.round(value * 100);

export function applyBundles(lines: BundleLine[]): BundleResult[] {
  const results: BundleResult[] = lines.map(() => null);
  const bundles = [...new Map(lines.flatMap((line) => line.bundles).map((b) => [b.id, b])).values()];
  const taken = new Set<number>();
  while (true) {
    let best: { bundle: MenuBundle; indexes: number[]; off: Map<number, number>; gain: number } | null = null;
    for (const bundle of bundles) {
      const indexes = lines
        .map((line, index) => (!taken.has(index) && line.bundles.some((b) => b.id === bundle.id) ? index : -1))
        .filter((index) => index >= 0);
      if (indexes.length === 0) continue;
      const units = indexes.flatMap((index) =>
        Array.from({ length: lines[index].quantity }, () => ({ index, price: cents(lines[index].listPrice) }))
      );
      const free = Math.floor(units.length / bundle.buyQuantity) * (bundle.buyQuantity - bundle.payQuantity);
      const sorted = [...units].sort((a, b) => a.price - b.price || b.index - a.index);
      const off = new Map<number, number>();
      for (const unit of sorted.slice(0, free)) off.set(unit.index, (off.get(unit.index) ?? 0) + unit.price);
      const total = [...off.values()].reduce((sum, value) => sum + value, 0);
      const replaced = indexes.reduce(
        (sum, index) => sum + (cents(lines[index].listPrice) - cents(lines[index].unitPrice)) * lines[index].quantity,
        0
      );
      const gain = total - replaced;
      if (total > 0 && gain > 0 && (!best || gain > best.gain)) best = { bundle, indexes, off, gain };
    }
    if (!best) return results;
    for (const index of best.indexes) {
      taken.add(index);
      results[index] = { bundle: best.bundle, discount: (best.off.get(index) ?? 0) / 100 };
    }
  }
}

/**
 * The bag's "Leve N, pague M": what it takes off on top of the lines as
 * shown (`off`: the free units, less the price promotions they replace),
 * and the bundles' names. The checkout's review is priced by the API.
 */
export function bagBundles(
  lines: { itemId: string; unitPrice: number; quantity: number }[],
  items: Map<string, { price: number; listPrice: number | null; bundles: MenuBundle[] }>
) {
  const results = applyBundles(
    lines.map((line) => {
      const item = items.get(line.itemId);
      return {
        listPrice: item?.listPrice ?? item?.price ?? line.unitPrice,
        unitPrice: line.unitPrice,
        quantity: line.quantity,
        bundles: item?.bundles ?? [],
      };
    })
  );
  let off = 0;
  const names = new Set<string>();
  results.forEach((result, index) => {
    if (!result) return;
    const line = lines[index];
    const item = items.get(line.itemId);
    const listPrice = item?.listPrice ?? item?.price ?? line.unitPrice;
    off += cents(result.discount) - (cents(listPrice) - cents(line.unitPrice)) * line.quantity;
    if (result.discount > 0) names.add(result.bundle.label);
  });
  return { off: off / 100, labels: [...names] };
}
