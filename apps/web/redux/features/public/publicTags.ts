/**
 * Cache tags of the customer's orders, shared by the public API, the
 * tracking page and the checkout. One place, so a refetch never misses a
 * spelling.
 */

/** One order's tracking page (by its public token). */
export const publicOrderTag = (token: string) => ({ type: "PublicOrder" as const, id: token });

/** The orders this device follows and the signed-in history ("Meus pedidos"). */
export const customerOrdersTag = { type: "PublicOrder" as const, id: "HISTORY" };
