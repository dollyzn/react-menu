import type { AssistantApprovalPreview, AssistantStockEntry } from "@react-menu/contracts";

export const STOCK_TYPE = { purchase: "Compra", waste: "Perda", adjustment: "Contagem" } as const;

/** The card's entries: a list, or the one entry of a card saved before lists. */
export function stockRows(preview: Extract<AssistantApprovalPreview, { kind: "record_stock" }>): Omit<AssistantStockEntry, "ingredientId">[] {
  return preview.rows ?? [preview];
}

/** "Compra", or "Compra e perda" when the entries mix kinds. */
export function stockKinds(rows: Pick<AssistantStockEntry, "type">[]) {
  const kinds = [...new Set(rows.map((row) => STOCK_TYPE[row.type]))];
  return kinds.map((kind, index) => (index === 0 ? kind : kind.toLowerCase())).join(" e ");
}
