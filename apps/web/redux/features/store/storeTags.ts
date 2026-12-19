/** Cache tags of a store and of its team: every API and realtime hook uses these. */
export const storeTag = (storeId: string) => ({ type: "Store" as const, id: storeId });

export const membersTag = (storeId: string) => ({ type: "Member" as const, id: storeId });
