import { useMemo, useState } from "react";
import type { CustomizedLine } from "@/lib/item-customization";
import { randomId } from "@/lib/idempotency";
import { unitsLeft } from "@/lib/stock";
import { ticketTotal, type TicketLine } from "@/components/app/pos/ticket-lines";

/**
 * A POS ticket's lines: adding (a plain item joins its line), changing the
 * quantity within what the stock allows, the units per item, the count and
 * the total. The store's POS and the partner's share it; each says how it
 * tells a stock limit (`onLimit`).
 */
export function useTicketLines({
  stockOf,
  onLimit,
}: {
  /** Units of an item the stock still has (null: no limit). */
  stockOf: (itemId: string) => number | null;
  /** "+" refused: the ticket already holds all the stock allows (`held` units of the item). */
  onLimit: (line: TicketLine, held: number) => void;
}) {
  const [lines, setLines] = useState<TicketLine[]>([]);

  const inTicket = useMemo(() => {
    const counts = new Map<string, number>();
    for (const line of lines) counts.set(line.itemId, (counts.get(line.itemId) ?? 0) + line.quantity);
    return counts;
  }, [lines]);

  /** Units the stock still allows for an item, after what the ticket holds (null = no limit). */
  const leftFor = (itemId: string) => unitsLeft(stockOf(itemId), inTicket.get(itemId) ?? 0);

  const total = ticketTotal(lines);
  const count = lines.reduce((sum, line) => sum + line.quantity, 0);

  /** A plain item (no picks, notes or discount) joins the line it already has; anything else is a new line. */
  const addToTicket = (line: CustomizedLine) =>
    setLines((current) => {
      const same = current.find(
        (l) =>
          l.itemId === line.itemId &&
          !l.notes &&
          !l.discount &&
          !line.notes &&
          l.addons.length === 0 &&
          line.addons.length === 0
      );
      if (same) return current.map((l) => (l === same ? { ...l, quantity: l.quantity + line.quantity } : l));
      return [...current, { ...line, key: randomId() }];
    });

  /** +1 / −1 on a line; a line at 0 leaves the ticket. */
  const changeQuantity = (key: string, delta: number) => {
    const line = lines.find((candidate) => candidate.key === key);
    if (delta > 0 && line && leftFor(line.itemId) === 0) {
      onLimit(line, inTicket.get(line.itemId) ?? 0);
      return;
    }
    setLines((current) =>
      current
        .map((candidate) => (candidate.key === key ? { ...candidate, quantity: candidate.quantity + delta } : candidate))
        .filter((candidate) => candidate.quantity > 0)
    );
  };

  return { lines, setLines, inTicket, leftFor, total, count, addToTicket, changeQuantity };
}
