import { baseApi } from "@/redux/api/baseApi";
import { IDEMPOTENCY_HEADER } from "@/lib/idempotency";
import type {
  WhatsAppConversationCopilot,
  WhatsAppConversationDetail,
  WhatsAppConversationMessage,
  WhatsAppConversationReplyInput,
  WhatsAppConversationsMeta,
  WhatsAppConversationSummary,
} from "@react-menu/contracts";
import { conversationTag, conversationsTag } from "./conversationTags";

export type ConversationFilter = "all" | "human" | "unread";

/** The store's WhatsApp conversations with the attendant (ADR 0030): front of house. */
export const conversationsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    /** The inbox (latest message first) and, in `meta`, how many wait for a person / are unread. */
    getConversations: build.query<
      { data: WhatsAppConversationSummary[]; meta: WhatsAppConversationsMeta },
      { storeId: string; filter?: ConversationFilter; search?: string }
    >({
      query: ({ storeId, filter, search }) => ({
        url: `stores/${storeId}/conversations`,
        params: {
          ...(filter && filter !== "all" && { filter }),
          ...(search && { search }),
        },
      }),
      providesTags: (_res, _err, { storeId }) => [conversationsTag(storeId)],
      extraOptions: { quiet: true },
    }),
    getConversation: build.query<WhatsAppConversationDetail, { storeId: string; id: string }>({
      query: ({ storeId, id }) => `stores/${storeId}/conversations/${id}`,
      providesTags: (_res, _err, { id }) => [conversationTag(id)],
      extraOptions: { quiet: true },
    }),
    /**
     * A person answers (a text, or the menu's card). The bubble shows at once
     * as "enviando"; `key` keeps a retry from sending it twice.
     */
    replyToConversation: build.mutation<
      WhatsAppConversationMessage,
      { storeId: string; id: string; input: WhatsAppConversationReplyInput; key: string; author: string }
    >({
      query: ({ storeId, id, input, key }) => ({
        url: `stores/${storeId}/conversations/${id}/messages`,
        method: "POST",
        body: input,
        headers: { [IDEMPOTENCY_HEADER]: key },
      }),
      async onQueryStarted({ storeId, id, input, key, author }, { dispatch, queryFulfilled }) {
        const patch = dispatch(
          conversationsApi.util.updateQueryData("getConversation", { storeId, id }, (draft) => {
            draft.messages.push({
              id: `local-${key}`,
              from: "staff",
              author,
              text: "text" in input ? input.text : "Cardápio",
              audio: false,
              tapped: false,
              buttons: [],
              link: "menu" in input ? { label: "Abrir cardápio", url: "#" } : null,
              menuImage: "menu" in input,
              media: null,
              status: "queued",
              at: new Date().toISOString(),
            });
            draft.state = "human";
          })
        );
        try {
          await queryFulfilled;
        } catch {
          patch.undo();
        }
      },
      invalidatesTags: (_res, _err, { storeId, id }) => [conversationsTag(storeId), conversationTag(id)],
    }),
    /** Opened by someone of the store: no longer unread (no refetch of the open one). */
    markConversationSeen: build.mutation<void, { storeId: string; id: string }>({
      query: ({ storeId, id }) => ({ url: `stores/${storeId}/conversations/${id}/seen`, method: "POST" }),
      invalidatesTags: (_res, _err, { storeId }) => [conversationsTag(storeId)],
      extraOptions: { background: true },
    }),
    /** A person takes it (`pause`) or gives it back to the bot (`resume`). */
    setConversationBot: build.mutation<
      WhatsAppConversationSummary,
      { storeId: string; id: string; action: "pause" | "resume" }
    >({
      query: ({ storeId, id, action }) => ({ url: `stores/${storeId}/conversations/${id}/${action}`, method: "POST" }),
      invalidatesTags: (_res, _err, { storeId, id }) => [conversationsTag(storeId), conversationTag(id)],
    }),
    /**
     * Pipo reads the conversation (summary, next step, replies). Free while
     * nothing new was written (the API keeps the last reading); `refresh`
     * asks anew. A POST that changes nothing: it never holds navigation.
     */
    askConversationCopilot: build.mutation<
      WhatsAppConversationCopilot,
      { storeId: string; id: string; refresh?: boolean }
    >({
      query: ({ storeId, id, refresh }) => ({
        url: `stores/${storeId}/conversations/${id}/copilot`,
        method: "POST",
        body: refresh ? { refresh: true } : {},
      }),
      extraOptions: { background: true, quiet: true },
    }),
  }),
});

export const {
  useAskConversationCopilotMutation,
  useGetConversationsQuery,
  useGetConversationQuery,
  useReplyToConversationMutation,
  useMarkConversationSeenMutation,
  useSetConversationBotMutation,
} = conversationsApi;
