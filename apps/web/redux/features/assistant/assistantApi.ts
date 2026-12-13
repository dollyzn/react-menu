import type {
  AssistantFeedbackInput,
  AssistantInsights,
  AssistantMessageFeedback,
  AssistantSuggestions,
  AssistantConversationDetail,
  AssistantCosts,
  AssistantConversationSummary,
  AssistantModelOption,
  AssistantModelsInput,
  AssistantSettings,
  AssistantSettingsInput,
  AssistantStatus,
} from "@react-menu/contracts";
import { baseApi } from "@/redux/api/baseApi";
import { couponsTag, promotionsTag } from "@/redux/features/discount/discountApi";
import { kitchenTag, ordersTag } from "@/redux/features/order/orderTags";
import { requestsTag, salesTag } from "@/redux/features/partner/partnersApi";
import { storeApi } from "@/redux/features/store/storeApi";
import { catalogTags } from "@/redux/features/catalog/catalogTags";
import { attendantTag, whatsappTag } from "@/redux/features/whatsapp/whatsappTags";
import { ingredientsTag, recipesTag } from "@/redux/features/inventory/inventoryTags";

const statusTag = (storeId: string) => ({ type: "Assistant" as const, id: `status-${storeId}` });
const listTag = (storeId: string) => ({ type: "Assistant" as const, id: `list-${storeId}` });
/** The store's ratings and usage per person (managers' insights). */
const insightsTag = (storeId: string) => ({ type: "Assistant" as const, id: `insights-${storeId}` });

type AnswerRef = { storeId: string; conversationId: string; messageId: string };
const feedbackUrl = ({ storeId, conversationId, messageId }: AnswerRef) =>
  `stores/${storeId}/assistant/conversations/${conversationId}/messages/${encodeURIComponent(messageId)}/feedback`;

/** The store assistant: its status, your conversations and (managers) its model. */
export const assistantApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getAssistantStatus: build.query<AssistantStatus, string>({
      query: (storeId) => `stores/${storeId}/assistant`,
      providesTags: (_res, _err, storeId) => [statusTag(storeId)],
    }),
    /** Estimated US$ today and this month (managers). */
    getAssistantCosts: build.query<AssistantCosts, string>({
      query: (storeId) => `stores/${storeId}/assistant-costs`,
      providesTags: (_res, _err, storeId) => [statusTag(storeId)],
    }),
    getAssistantConversations: build.query<AssistantConversationSummary[], string>({
      query: (storeId) => `stores/${storeId}/assistant/conversations`,
      providesTags: (_res, _err, storeId) => [listTag(storeId)],
    }),
    getAssistantConversation: build.query<AssistantConversationDetail, { storeId: string; id: string }>({
      query: ({ storeId, id }) => `stores/${storeId}/assistant/conversations/${id}`,
      // Always the saved version: the chat itself holds the live one.
      keepUnusedDataFor: 0,
      // The panel says it itself (a lost conversation just starts a new one).
      extraOptions: { quiet: true },
    }),
    deleteAssistantConversation: build.mutation<void, { storeId: string; id: string }>({
      query: ({ storeId, id }) => ({ url: `stores/${storeId}/assistant/conversations/${id}`, method: "DELETE" }),
      invalidatesTags: (_res, _err, { storeId }) => [listTag(storeId)],
    }),
    updateAssistantSettings: build.mutation<
      AssistantSettings,
      { storeId: string; data: AssistantSettingsInput }
    >({
      query: ({ storeId, data }) => ({ url: `stores/${storeId}/assistant-settings`, method: "PUT", body: data }),
      invalidatesTags: (_res, _err, { storeId }) => [{ type: "Store", id: storeId }, statusTag(storeId)],
      // The saved list goes into the store at once: the next change (made
      // before the refetch lands) builds on it, not on the list before.
      async onQueryStarted({ storeId }, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          dispatch(
            storeApi.util.updateQueryData("getStoreById", storeId, (store) => {
              store.assistantEnabled = data.enabled;
              store.assistantProviders = data.providers;
              store.assistantModels = data.models;
              store.assistantDefaultModel = data.defaultModel;
            })
          );
        } catch {
          // Nothing saved: nothing to change.
        }
      },
    }),
    /** Three next questions for the conversation's last answer (empty while a change waits). */
    suggestAssistantQuestions: build.mutation<AssistantSuggestions, { storeId: string; id: string; model: string | null }>({
      query: ({ storeId, id, model }) => ({
        url: `stores/${storeId}/assistant/conversations/${id}/suggestions`,
        method: "POST",
        body: model ? { model } : {},
      }),
      // Extra and silent: without them, the panel's own suggestions stay.
      extraOptions: { quiet: true, background: true },
    }),
    /** 👍/👎 on an answer (again replaces it). The footer shows its own errors. */
    rateAssistantAnswer: build.mutation<AssistantMessageFeedback, AnswerRef & { data: AssistantFeedbackInput }>({
      query: ({ data, ...answer }) => ({ url: feedbackUrl(answer), method: "PUT", body: data }),
      invalidatesTags: (_res, _err, { storeId }) => [insightsTag(storeId)],
      extraOptions: { quiet: true, background: true },
    }),
    /** Takes the rating back. */
    clearAssistantRating: build.mutation<void, AnswerRef>({
      query: (answer) => ({ url: feedbackUrl(answer), method: "DELETE" }),
      invalidatesTags: (_res, _err, { storeId }) => [insightsTag(storeId)],
      extraOptions: { quiet: true, background: true },
    }),
    /** Managers: how useful Pipo was (totals only) and who uses it the most. */
    getAssistantInsights: build.query<AssistantInsights, { storeId: string; days: number }>({
      query: ({ storeId, days }) => `stores/${storeId}/assistant-insights?days=${days}`,
      providesTags: (_res, _err, { storeId }) => [insightsTag(storeId), statusTag(storeId)],
    }),
    /** The chat models of a key (a POST: the key goes in the body, never in a URL). */
    listAssistantModels: build.mutation<AssistantModelOption[], { storeId: string; data: AssistantModelsInput }>({
      query: ({ storeId, data }) => ({ url: `stores/${storeId}/assistant-settings/models`, method: "POST", body: data }),
      // The field shows the error itself.
      extraOptions: { quiet: true, background: true },
    }),
  }),
});

/** After an answer: today's count and the conversation list changed. */
export const assistantTagsAfterAnswer = (storeId: string) => [statusTag(storeId), listTag(storeId)];

/**
 * What an approved change can touch (prices, items, stock, the store, an
 * order): the panel's lists refetch, as after their own forms.
 */
export const panelTagsAfterWrite = (storeId: string) => [
  { type: "Store" as const, id: storeId },
  // Prices, items, add-ons and choice groups, the menu included.
  ...catalogTags(storeId),
  ingredientsTag(storeId),
  // Recipes (Pipo's set_recipe): every item's and add-on's.
  recipesTag(storeId),
  ordersTag(storeId),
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

export const {
  useGetAssistantStatusQuery,
  useGetAssistantConversationsQuery,
  useGetAssistantCostsQuery,
  useLazyGetAssistantConversationQuery,
  useDeleteAssistantConversationMutation,
  useUpdateAssistantSettingsMutation,
  useListAssistantModelsMutation,
  useSuggestAssistantQuestionsMutation,
  useRateAssistantAnswerMutation,
  useClearAssistantRatingMutation,
  useGetAssistantInsightsQuery,
} = assistantApi;
