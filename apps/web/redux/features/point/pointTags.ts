/**
 * Cache tags of the card machines' setup, shared by the APIs that change it
 * (machines on and off here, and a deleted partner's machines going back to
 * the store). Apart from `pointApi`, which imports the partners' API: one
 * place, without a circular import.
 */

/**
 * Whose charges: the store's POS (default) or the partner area (ADR 0024),
 * which charges the partner's orders on the partner's machine.
 */
export type PointArea = "store" | "partner";

/** The charges waiting on the machines of the store's POS, or of the partner area. */
export const chargesTag = (storeId: string, area?: PointArea) => ({
  type: "PointConfig" as const,
  id: `charges-${area === "partner" ? "partner-" : ""}${storeId}`,
});

/** What the POS needs: the machines on and how they charge. */
export const configTag = (storeId: string) => ({ type: "PointConfig" as const, id: storeId });

/** Every machine of the store's Mercado Pago account (managers). */
export const terminalsTag = (storeId: string) => ({ type: "PointConfig" as const, id: `terminals-${storeId}` });
