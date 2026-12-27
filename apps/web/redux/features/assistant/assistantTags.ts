import { couponsTag, promotionsTag } from "@/redux/features/discount/discountApi";
import { kitchenTag, ordersTag, payLaterTag } from "@/redux/features/order/orderTags";
import { requestsTag, salesTag } from "@/redux/features/partner/partnersApi";
import { catalogTags } from "@/redux/features/catalog/catalogTags";
import { attendantTag, whatsappTag } from "@/redux/features/whatsapp/whatsappTags";
import { ingredientsTag, recipesTag } from "@/redux/features/inventory/inventoryTags";
import { storeTag } from "@/redux/features/store/storeTags";

/** Cache tags of Pipo in a store, and what his changes refetch. */

export const statusTag = (storeId: string) => ({ type: "Assistant" as const, id: `status-${storeId}` });
export const listTag = (storeId: string) => ({ type: "Assistant" as const, id: `list-${storeId}` });
/** The store's ratings and usage per person (managers' insights). */
export const insightsTag = (storeId: string) => ({ type: "Assistant" as const, id: `insights-${storeId}` });

/** After an answer: today's count and the conversation list changed. */
export const assistantTagsAfterAnswer = (storeId: string) => [statusTag(storeId), listTag(storeId)];

/**
 * What an approved change can touch (prices, items, stock, the store, an
 * order): the panel's lists refetch, as after their own forms.
 */
export const panelTagsAfterWrite = (storeId: string) => [
  storeTag(storeId),
  // Prices, items, add-ons and choice groups, the menu included.
  ...catalogTags(storeId),
  ingredientsTag(storeId),
  // Recipes (Pipo's set_recipe): every item's and add-on's.
  recipesTag(storeId),
  ordersTag(storeId),
  // "Pagar depois": received, handed over or cancelled.
  payLaterTag(storeId),
  // Partners (ADR 0024): a settlement, a cancellation answered.
  salesTag(storeId),
  requestsTag(storeId),
  kitchenTag(storeId),
  // WhatsApp (ADR 0025, 0030): the notices and the attendant turned on or off, as the tab shows them.
  whatsappTag(storeId),
  attendantTag(storeId),
  // Promotions and coupons (ADR 0029): created, paused or resumed.
  promotionsTag(storeId),
  couponsTag(storeId),
];
