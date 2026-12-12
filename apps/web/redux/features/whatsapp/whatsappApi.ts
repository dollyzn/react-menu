import { baseApi } from "@/redux/api/baseApi";
import type {
  WhatsAppAttendantStatus,
  WhatsAppConnectInput,
  WhatsAppConnection,
  WhatsAppMessageLog,
  WhatsAppMessagesMeta,
  WhatsAppSettingsInput,
} from "@react-menu/contracts";

const tag = (storeId: string) => ({ type: "WhatsApp" as const, id: storeId });
const messagesTag = (storeId: string) => ({ type: "WhatsApp" as const, id: `messages-${storeId}` });

/** The store's WhatsApp number (ADR 0025): managers only. */
export const whatsappApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getWhatsApp: build.query<WhatsAppConnection, string>({
      query: (storeId) => `stores/${storeId}/whatsapp`,
      providesTags: (_res, _err, storeId) => [tag(storeId)],
    }),
    /** Embedded Signup finished (or the development fake): the answer is the new state. */
    connectWhatsApp: build.mutation<WhatsAppConnection, { storeId: string; input: WhatsAppConnectInput }>({
      query: ({ storeId, input }) => ({ url: `stores/${storeId}/whatsapp`, method: "POST", body: input }),
      async onQueryStarted({ storeId }, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled;
        dispatch(whatsappApi.util.upsertQueryData("getWhatsApp", storeId, data));
      },
    }),
    /** The number and templates read again from Meta, the webhook override applied again. */
    refreshWhatsApp: build.mutation<WhatsAppConnection, string>({
      query: (storeId) => ({ url: `stores/${storeId}/whatsapp/refresh`, method: "POST" }),
      async onQueryStarted(storeId, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled;
        dispatch(whatsappApi.util.upsertQueryData("getWhatsApp", storeId, data));
      },
    }),
    /** A switch flips at once and goes back if the API refuses. */
    updateWhatsAppSettings: build.mutation<WhatsAppConnection, { storeId: string; input: WhatsAppSettingsInput }>({
      query: ({ storeId, input }) => ({ url: `stores/${storeId}/whatsapp/settings`, method: "PUT", body: input }),
      async onQueryStarted({ storeId, input }, { dispatch, queryFulfilled }) {
        const patch = dispatch(
          whatsappApi.util.updateQueryData("getWhatsApp", storeId, (draft) => {
            if (!draft.account) return;
            const { notices, attendantEnabled, attendantAi, attendantModel, ...switches } = input;
            Object.assign(draft.account, switches);
            if (attendantEnabled !== undefined) draft.account.attendant.enabled = attendantEnabled;
            if (attendantAi !== undefined) draft.account.attendant.ai = attendantAi;
            if (attendantModel !== undefined) draft.account.attendant.model = attendantModel;
            for (const notice of draft.account.notices) {
              const on = notices?.[notice.kind];
              if (on !== undefined) notice.enabled = on;
            }
          })
        );
        try {
          const { data } = await queryFulfilled;
          dispatch(whatsappApi.util.upsertQueryData("getWhatsApp", storeId, data));
        } catch {
          patch.undo();
        }
      },
    }),
    disconnectWhatsApp: build.mutation<void, string>({
      query: (storeId) => ({ url: `stores/${storeId}/whatsapp`, method: "DELETE" }),
      invalidatesTags: (_res, _err, storeId) => [tag(storeId), messagesTag(storeId)],
    }),
    /** The last messages and, in `meta.today`, today's count per status. */
    getWhatsAppMessages: build.query<{ data: WhatsAppMessageLog[]; meta: WhatsAppMessagesMeta }, string>({
      query: (storeId) => `stores/${storeId}/whatsapp/messages`,
      providesTags: (_res, _err, storeId) => [messagesTag(storeId)],
      extraOptions: { quiet: true },
    }),
    /** The attendant's models, audios and usage today and this month (ADR 0030). */
    getWhatsAppAttendant: build.query<WhatsAppAttendantStatus, string>({
      query: (storeId) => `stores/${storeId}/whatsapp/attendant`,
      providesTags: (_res, _err, storeId) => [{ type: "WhatsApp" as const, id: `attendant-${storeId}` }],
      extraOptions: { quiet: true },
    }),
  }),
});

export const {
  useGetWhatsAppQuery,
  useConnectWhatsAppMutation,
  useRefreshWhatsAppMutation,
  useUpdateWhatsAppSettingsMutation,
  useDisconnectWhatsAppMutation,
  useGetWhatsAppMessagesQuery,
  useGetWhatsAppAttendantQuery,
} = whatsappApi;
