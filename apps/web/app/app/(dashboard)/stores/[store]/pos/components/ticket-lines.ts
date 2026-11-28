import type { CustomizedLine } from "@/app/(menu)/_components/item-detail";
import { lineAddonsInput } from "@/redux/slices/cart";

/** A line of the POS ticket: what `ItemCustomizer` built, with a key of its own. */
export type TicketLine = CustomizedLine & { key: string };

export const unitTotal = (line: CustomizedLine) =>
  line.unitPrice + line.addons.reduce((sum, addon) => sum + addon.price, 0);
export const lineTotal = (line: CustomizedLine) => unitTotal(line) * line.quantity;
/** To the cent: a float sum (1.1 + 2.2) would make the exact cash amount look short. */
export const ticketTotal = (lines: CustomizedLine[]) =>
  Math.round(lines.reduce((sum, line) => sum + lineTotal(line), 0) * 100) / 100;
export const linesInput = (lines: TicketLine[]) =>
  lines.map((line) => ({
    itemId: line.itemId,
    quantity: line.quantity,
    ...lineAddonsInput(line.addons),
    notes: line.notes || undefined,
  }));
/** Same item, picks (in the order chosen: it sets their prices) and notes. */
export const sameLine = (a: CustomizedLine, b: CustomizedLine) =>
  a.itemId === b.itemId &&
  a.notes === b.notes &&
  a.addons.map((addon) => `${addon.groupId ?? ""}:${addon.id}`).join("|") ===
    b.addons.map((addon) => `${addon.groupId ?? ""}:${addon.id}`).join("|");

/**
 * POS toasts show at the top: the default corner (bottom right) is where the
 * ticket's "Enviar para a cozinha" button sits.
 */
export const POS_TOAST = { position: "top-center" } as const;
