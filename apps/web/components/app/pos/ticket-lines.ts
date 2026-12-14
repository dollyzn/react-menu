import type { ManualDiscountInput } from "@react-menu/contracts";
import type { CustomizedLine } from "@/lib/item-customization";
import { manualDiscountAmount } from "@/lib/discounts";
import { lineAddonsInput } from "@/redux/slices/cart";

/**
 * A line of the POS ticket: what `ItemCustomizer` built, with a key of its
 * own and, on the store's POS, a discount given on it (ADR 0029).
 */
export type TicketLine = CustomizedLine & { key: string; discount?: ManualDiscountInput | null };

export const unitTotal = (line: CustomizedLine) =>
  line.unitPrice + line.addons.reduce((sum, addon) => sum + addon.price, 0);
/** The line before its discount, to the cent. */
export const lineTotal = (line: CustomizedLine) => Math.round(unitTotal(line) * line.quantity * 100) / 100;
/** What the line's discount takes off (as the API: never more than the line). */
export const lineDiscount = (line: CustomizedLine & { discount?: ManualDiscountInput | null }) =>
  line.discount ? manualDiscountAmount(line.discount, lineTotal(line)) : 0;
/** What the line sells for, after its discount. */
export const lineNet = (line: CustomizedLine & { discount?: ManualDiscountInput | null }) =>
  Math.round((lineTotal(line) - lineDiscount(line)) * 100) / 100;
/** To the cent: a float sum (1.1 + 2.2) would make the exact cash amount look short. */
export const ticketTotal = (lines: (CustomizedLine & { discount?: ManualDiscountInput | null })[]) =>
  Math.round(lines.reduce((sum, line) => sum + lineNet(line), 0) * 100) / 100;
/** The lines' discounts together. */
export const ticketLineDiscounts = (lines: (CustomizedLine & { discount?: ManualDiscountInput | null })[]) =>
  Math.round(lines.reduce((sum, line) => sum + lineDiscount(line), 0) * 100) / 100;
export const linesInput = (lines: TicketLine[]) =>
  lines.map((line) => ({
    itemId: line.itemId,
    quantity: line.quantity,
    ...lineAddonsInput(line.addons),
    notes: line.notes || undefined,
    ...(line.discount && { discount: line.discount }),
  }));
const discountKey = (discount?: ManualDiscountInput | null) =>
  discount ? `${discount.type}:${discount.value}:${discount.reason ?? ""}` : "";
/**
 * Same item, picks (in the order chosen: it sets their prices), notes and
 * discount. A line with a discount in R$ never joins another: it is off the
 * whole line, and the joined line would keep only one of them.
 */
export const sameLine = (
  a: CustomizedLine & { discount?: ManualDiscountInput | null },
  b: CustomizedLine & { discount?: ManualDiscountInput | null }
) =>
  a.itemId === b.itemId &&
  a.notes === b.notes &&
  a.discount?.type !== "amount" &&
  discountKey(a.discount) === discountKey(b.discount) &&
  a.addons.map((addon) => `${addon.groupId ?? ""}:${addon.id}`).join("|") ===
    b.addons.map((addon) => `${addon.groupId ?? ""}:${addon.id}`).join("|");

/**
 * POS toasts show at the top: the default corner (bottom right) is where the
 * ticket's "Enviar para a cozinha" button sits.
 */
export const POS_TOAST = { position: "top-center" } as const;
