/**
 * Cache tags of orders and the kitchen, shared by every API and hook that
 * reads or changes them (order, kitchen, card machine, partners, the
 * assistant, realtime). One place, so a refetch never misses a spelling.
 */

/** Today's board and the history of a store. */
export const ordersTag = (storeId: string) => ({ type: "Order" as const, id: `store-${storeId}` });

/** One order's detail. */
export const orderTag = (orderId: string) => ({ type: "Order" as const, id: orderId });

/**
 * The managers' "Pagar depois" (every day, so not refetched on every board
 * event): changed by sending, marking, receiving, delivering or cancelling.
 */
export const payLaterTag = (storeId: string) => ({ type: "Order" as const, id: `pay-later-${storeId}` });

/** The kitchen's queue. */
export const kitchenTag = (storeId: string) => ({ type: "Kitchen" as const, id: storeId });
