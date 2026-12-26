import type { ProductionBatch } from "@react-menu/contracts";

/** One batch's identity across the queue and "Fazer agora" (its layoutId too). */
export function batchId(batch: ProductionBatch) {
  return batch.key + batch.units.map((unit) => unit.lineId).join();
}

export const LAYOUT_SPRING = { type: "spring", stiffness: 300, damping: 32 } as const;

/**
 * The filling at a glance: the ingredients' badges except the dough every
 * pastry has, one per look (emoji, color and tag), so Catupiry and Mussarela
 * both show.
 */
export function fillingIcons(batch: ProductionBatch) {
  const seen = new Set<string>();
  return batch.ingredients
    .filter(({ badge }) => {
      const look = `${badge.emoji}|${badge.color}|${badge.label ?? ""}`;
      if (!badge.emoji || badge.emoji === "🥟" || seen.has(look)) return false;
      seen.add(look);
      return true;
    })
    .slice(0, 4);
}

/** The notes about whole orders in the batch, once per order; numbered only when it feeds several. */
export function orderNotes(batch: ProductionBatch) {
  const orders = new Map(batch.units.map((unit) => [unit.orderId, unit]));
  return [...orders.values()].flatMap(({ orderNumber, orderNotes: text }) =>
    text ? [{ number: orders.size > 1 ? orderNumber : undefined, text }] : []
  );
}
