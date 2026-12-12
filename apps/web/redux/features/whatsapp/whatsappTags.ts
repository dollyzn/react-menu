/** Cache tags of the store's WhatsApp (ADR 0025, 0030): every API and Pipo use these. */
export const whatsappTag = (storeId: string) => ({ type: "WhatsApp" as const, id: storeId });
export const whatsappMessagesTag = (storeId: string) => ({ type: "WhatsApp" as const, id: `messages-${storeId}` });
/** The attendant's models, transcription and usage (Loja › WhatsApp). */
export const attendantTag = (storeId: string) => ({ type: "WhatsApp" as const, id: `attendant-${storeId}` });
