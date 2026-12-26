import type { OrderItem } from "@react-menu/contracts";

/**
 * A line's name on the staff screens: "Pastel de Frango com Catupiry" when a
 * choice renames the item (the API's `displayName`), else the item's name.
 */
export const lineName = (line: Pick<OrderItem, "name" | "displayName">) => line.displayName ?? line.name;

/** "2× Pastel de Carne, 1× Caldo de Cana": an order's lines in one line of text. */
export const linesSummary = (lines: Pick<OrderItem, "name" | "displayName" | "quantity">[]) =>
  lines.map((line) => `${line.quantity}× ${lineName(line)}`).join(", ");

/** The add-ons to list beside `lineName`: not the picks it already says ("Pastel de Mussarela (Cortado ao meio)"). */
export const addonsBesidesName = (line: Pick<OrderItem, "addons">) => line.addons.filter((addon) => !addon.inName);
