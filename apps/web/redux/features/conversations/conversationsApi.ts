import { baseApi } from "@/redux/api/baseApi";
import type { WhatsAppConversationDetail, WhatsAppConversationSummary } from "@react-menu/contracts";

const listTag = (storeId: string) => ({ type: "Conversation" as const, id: `list-${storeId}` });
const oneTag = (id: string) => ({ type: "Conversation" as const, id });

/** The store's WhatsApp conversations with the attendant (ADR 0030): front of house. */
export const conversationsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getConversations: build.query<WhatsAppConversationSummary[], { storeId: string; human?: boolean }>({
      query: ({ storeId, human }) => ({ url: `stores/${storeId}/conversations`, params: human ? { human: 1 } : undefined }),
      providesTags: (_res, _err, { storeId }) => [listTag(storeId)],
      extraOptions: { quiet: true },
    }),
    getConversation: build.query<WhatsAppConversationDetail, { storeId: string; id: string }>({
      query: ({ storeId, id }) => `stores/${storeId}/conversations/${id}`,
      providesTags: (_res, _err, { id }) => [oneTag(id)],
      extraOptions: { quiet: true },
    }),
    /** A person takes it (`pause`) or gives it back to the bot (`resume`). */
    setConversationBot: build.mutation<
      WhatsAppConversationSummary,
      { storeId: string; id: string; action: "pause" | "resume" }
    >({
      query: ({ storeId, id, action }) => ({ url: `stores/${storeId}/conversations/${id}/${action}`, method: "POST" }),
      invalidatesTags: (_res, _err, { storeId, id }) => [listTag(storeId), oneTag(id)],
    }),
  }),
});

export const { useGetConversationsQuery, useGetConversationQuery, useSetConversationBotMutation } = conversationsApi;
