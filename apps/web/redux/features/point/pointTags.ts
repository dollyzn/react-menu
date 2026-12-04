/**
 * Cache tags of the card machines' setup, shared by the APIs that change it
 * (machines on and off here, and a deleted partner's machines going back to
 * the store). Apart from `pointApi`, which imports the partners' API: one
 * place, without a circular import.
 */

/** What the POS needs: the machines on and how they charge. */
export const configTag = (storeId: string) => ({ type: "PointConfig" as const, id: storeId });

/** Every machine of the store's Mercado Pago account (managers). */
export const terminalsTag = (storeId: string) => ({ type: "PointConfig" as const, id: `terminals-${storeId}` });
