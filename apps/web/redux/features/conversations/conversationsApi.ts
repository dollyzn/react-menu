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

export type ConversationFilter = "all" | "human" | "unread" | "archived";

type ListArgs = { storeId: string; filter?: ConversationFilter; search?: string; perPage?: number };
type ListData = { data: WhatsAppConversationSummary[]; meta: WhatsAppConversationsMeta };

/**
 * A row's change seen at once in every list of the store on screen (each
 * filter and search is its own cache entry): `change` edits the row and the
 * counters, or answers false to take the row out of that list. The API's
 * answer comes back with the refetch.
 */
function patchLists(
  dispatch: (action: unknown) => unknown,
  getState: () => unknown,
  storeId: string,
  id: string,
  change: (row: WhatsAppConversationSummary, list: ListData, filter: ConversationFilter) => boolean
) {
  const patches: { undo: () => void }[] = [];
  const entries = conversationsApi.util.selectInvalidatedBy(getState() as never, [conversationsTag(storeId)]);
  for (const entry of entries) {
    if (entry.endpointName !== "getConversations") continue;
    const args = entry.originalArgs as ListArgs;
    patches.push(
      dispatch(
        conversationsApi.util.updateQueryData("getConversations", args, (draft) => {
          const index = draft.data.findIndex((row) => row.id === id);
          if (index < 0) return;
          if (!change(draft.data[index], draft, args.filter ?? "all")) {
            draft.data.splice(index, 1);
            draft.meta.total = Math.max(0, draft.meta.total - 1);
          }
        })
      ) as { undo: () => void }
    );
  }
  return () => patches.forEach((patch) => patch.undo());
}

/** The store's WhatsApp conversations with the attendant (ADR 0030): front of house. */
/** A sent photo's preview is freed at the latest this long after sending (the poll reads it in 60 s). */
const RELEASE_GIVE_UP_MS = 5 * 60 * 1000;

export const conversationsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    /** The inbox (latest message first) and, in `meta`, how many wait for a person / are unread. */
    getConversations: build.query<
      { data: WhatsAppConversationSummary[]; meta: WhatsAppConversationsMeta },
      { storeId: string; filter?: ConversationFilter; search?: string; perPage?: number }
    >({
      query: ({ storeId, filter, search, perPage }) => ({
        url: `stores/${storeId}/conversations`,
        params: {
          ...(filter && filter !== "all" && { filter }),
          ...(search && { search }),
          ...(perPage && { perPage }),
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
      {
        storeId: string;
        id: string;
        input: WhatsAppConversationReplyInput;
        key: string;
        author: string;
        /** The quoted message as the bubble shows it at once (`input.replyTo`'s). */
        quote?: WhatsAppConversationMessage["replyTo"];
      }
    >({
      query: ({ storeId, id, input, key }) => ({
        url: `stores/${storeId}/conversations/${id}/messages`,
        method: "POST",
        body: input,
        headers: { [IDEMPOTENCY_HEADER]: key },
      }),
      // The composer says why it didn't go (and gives the text back): no second, global toast.
      extraOptions: { quiet: true },
      async onQueryStarted({ storeId, id, input, key, author, quote }, { dispatch, queryFulfilled }) {
        const patch = dispatch(
          conversationsApi.util.updateQueryData("getConversation", { storeId, id }, (draft) => {
            const at = new Date().toISOString();
            const base = {
              from: "staff" as const,
              author,
              fromPhone: false,
              audio: false,
              tapped: false,
              edited: false,
              deleted: false,
              buttons: [],
              menuImage: false,
              media: null,
              error: null,
              status: "queued" as const,
              at,
            };
            // The menu: drawn as it goes (the detail's `menuPreview`: its text, the carousel or the card).
            draft.messages.push({
              ...base,
              id: `local-${key}`,
              ...("menu" in input
                ? draft.menuPreview
                : { text: input.text, link: null, list: null, menuImage: false, menuCards: null }),
              replyTo: quote ?? null,
              menuPage: null,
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
    /**
     * A person sends a photo or a document with a caption. The bubble shows
     * at once ("enviando", a photo from `preview`, the browser's copy);
     * `key` keeps a retry from sending it twice.
     */
    sendConversationAttachment: build.mutation<
      WhatsAppConversationMessage,
      {
        storeId: string;
        id: string;
        file: File;
        caption: string;
        key: string;
        author: string;
        /** The message it answers (its id in the thread) and how its bubble shows it. */
        quote?: NonNullable<WhatsAppConversationMessage["replyTo"]> | null;
        /**
         * A `blob:` URL of the photo while it goes. Once sent, this endpoint frees it when
         * the API's copy has replaced the bubble; a send that failed gives it back to the box.
         */
        preview: string | null;
      }
    >({
      query: ({ storeId, id, file, caption, key, quote }) => {
        const body = new FormData();
        body.append("file", file);
        if (caption.trim()) body.append("caption", caption.trim());
        if (quote?.id) body.append("replyTo", quote.id);
        return {
          url: `stores/${storeId}/conversations/${id}/attachments`,
          method: "POST",
          body,
          headers: { [IDEMPOTENCY_HEADER]: key },
        };
      },
      extraOptions: { quiet: true },
      async onQueryStarted({ storeId, id, file, caption, key, author, preview, quote }, { dispatch, getState, queryFulfilled }) {
        const image = preview !== null;
        const patch = dispatch(
          conversationsApi.util.updateQueryData("getConversation", { storeId, id }, (draft) => {
            draft.messages.push({
              id: `local-${key}`,
              from: "staff",
              author,
              fromPhone: false,
              text: caption.trim(),
              audio: false,
              tapped: false,
              edited: false,
              deleted: false,
              buttons: [],
              link: null,
              replyTo: quote ?? null,
              list: null,
              menuImage: false,
              menuPage: null,
              menuCards: null,
              media: {
                kind: image ? "image" : "document",
                name: image ? null : file.name,
                path: preview,
                problem: null,
                transcript: null,
              },
              error: null,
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
          return;
        }
        if (!preview) return;
        // The bubble shows the photo from the browser until the conversation is read again
        // (realtime, the invalidation, or the poll): freed once its local copy is gone.
        const select = conversationsApi.endpoints.getConversation.select({ storeId, id });
        const started = Date.now();
        const release = () => {
          const shown = select(getState() as never).data?.messages.some((message) => message.id === `local-${key}`);
          if (!shown || Date.now() - started > RELEASE_GIVE_UP_MS) URL.revokeObjectURL(preview);
          else setTimeout(release, 2_000);
        };
        setTimeout(release, 2_000);
      },
      invalidatesTags: (_res, _err, { storeId, id }) => [conversationsTag(storeId), conversationTag(id)],
    }),
    /** Opened by someone of the store: no longer unread (no refetch of the open one). */
    markConversationSeen: build.mutation<void, { storeId: string; id: string }>({
      query: ({ storeId, id }) => ({ url: `stores/${storeId}/conversations/${id}/seen`, method: "POST" }),
      invalidatesTags: (_res, _err, { storeId }) => [conversationsTag(storeId)],
      extraOptions: { background: true },
    }),
    /**
     * Unread again for the team ("Marcar como não lida"): the dot shows at
     * once; the page closes the conversation first, or opening it would read it.
     */
    markConversationUnread: build.mutation<WhatsAppConversationSummary, { storeId: string; id: string }>({
      query: ({ storeId, id }) => ({ url: `stores/${storeId}/conversations/${id}/unread`, method: "POST" }),
      async onQueryStarted({ storeId, id }, { dispatch, getState, queryFulfilled }) {
        const undo = patchLists(dispatch, getState, storeId, id, (row, list) => {
          if (!row.unread && !row.archived) list.meta.unread += 1;
          row.unread = true;
          return true;
        });
        await queryFulfilled.catch(undo);
      },
      invalidatesTags: (_res, _err, { storeId }) => [conversationsTag(storeId)],
    }),
    /**
     * Off the inbox into "Arquivadas" (`archive`), or back (`unarchive`): the
     * row leaves the list on screen at once, the counters follow.
     */
    setConversationArchived: build.mutation<
      WhatsAppConversationSummary,
      /** `seenUpTo`: the customer's last message on screen (a newer one keeps it in the inbox). */
      { storeId: string; id: string; action: "archive" | "unarchive"; seenUpTo?: string }
    >({
      query: ({ storeId, id, action, seenUpTo }) => ({
        url: `stores/${storeId}/conversations/${id}/${action}`,
        method: "POST",
        body: action === "archive" && seenUpTo ? { seenUpTo } : undefined,
      }),
      async onQueryStarted({ storeId, id, action }, { dispatch, getState, queryFulfilled }) {
        const archive = action === "archive";
        const undoLists = patchLists(dispatch, getState, storeId, id, (row, list, filter) => {
          if (row.archived === archive) return true;
          const step = archive ? -1 : 1;
          if (row.waiting) list.meta.waiting += step;
          if (row.unread) list.meta.unread += step;
          list.meta.archived -= step;
          row.archived = archive;
          return (filter === "archived") === archive;
        });
        const detail = dispatch(
          conversationsApi.util.updateQueryData("getConversation", { storeId, id }, (draft) => {
            draft.archived = archive;
          })
        );
        await queryFulfilled.catch(() => {
          undoLists();
          detail.undo();
        });
      },
      invalidatesTags: (_res, _err, { storeId, id }) => [conversationsTag(storeId), conversationTag(id)],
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
     * A reply that didn't go, sent again (the same content): queued on screen
     * at once, the API's answer in its place; undone when it refuses.
     */
    retryConversationMessage: build.mutation<
      WhatsAppConversationMessage,
      { storeId: string; id: string; messageId: string }
    >({
      query: ({ storeId, id, messageId }) => ({
        url: `stores/${storeId}/conversations/${id}/messages/${messageId.replace(/^out-/, "")}/retry`,
        method: "POST",
      }),
      extraOptions: { quiet: true },
      async onQueryStarted({ storeId, id, messageId }, { dispatch, queryFulfilled }) {
        const update = (change: (message: WhatsAppConversationMessage) => void) =>
          dispatch(
            conversationsApi.util.updateQueryData("getConversation", { storeId, id }, (draft) => {
              const message = draft.messages.find((row) => row.id === messageId);
              if (message) change(message);
            })
          );
        const patch = update((message) => {
          message.status = "queued";
          message.error = null;
        });
        try {
          const { data } = await queryFulfilled;
          update((message) => Object.assign(message, data));
        } catch {
          patch.undo();
        }
      },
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
  useRetryConversationMessageMutation,
  useGetConversationsQuery,
  useGetConversationQuery,
  useReplyToConversationMutation,
  useSendConversationAttachmentMutation,
  useMarkConversationSeenMutation,
  useMarkConversationUnreadMutation,
  useSetConversationArchivedMutation,
  useSetConversationBotMutation,
} = conversationsApi;
