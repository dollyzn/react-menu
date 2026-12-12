/** Cache tags of the WhatsApp conversations (ADR 0030): the API and realtime use the same. */
export const conversationsTag = (storeId: string) => ({ type: "Conversation" as const, id: `list-${storeId}` });
export const conversationTag = (id: string) => ({ type: "Conversation" as const, id });
