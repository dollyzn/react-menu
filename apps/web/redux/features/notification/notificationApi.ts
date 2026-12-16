import type { AnnouncementAudience, AnnouncementInput, Notification, NotificationListMeta, PaginationMeta } from "@react-menu/contracts";
import { IDEMPOTENCY_HEADER } from "@/lib/idempotency";
import { baseApi } from "@/redux/api/baseApi";
import { notificationsTag } from "./notificationTags";

/** GET /notifications after the RTK Query envelope unwrap. */
export type NotificationList = {
  data: Notification[];
  meta: PaginationMeta & NotificationListMeta;
};

export const notificationApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getNotifications: build.query<NotificationList, { perPage?: number } | void>({
      query: (arg) => `notifications?perPage=${arg?.perPage ?? 30}`,
      providesTags: [notificationsTag],
    }),

    markNotificationAsRead: build.mutation<void, string>({
      query: (id) => ({ url: `notifications/${id}/read`, method: "PATCH" }),
      extraOptions: { background: true },
      invalidatesTags: [notificationsTag],
    }),

    markAllNotificationsAsRead: build.mutation<void, void>({
      query: () => ({ url: "notifications/read-all", method: "POST" }),
      extraOptions: { background: true },
      invalidatesTags: [notificationsTag],
    }),

    deleteNotification: build.mutation<void, string>({
      query: (id) => ({ url: `notifications/${id}`, method: "DELETE" }),
      invalidatesTags: [notificationsTag],
    }),

    clearNotifications: build.mutation<void, void>({
      query: () => ({ url: "notifications", method: "DELETE" }),
      invalidatesTags: [notificationsTag],
    }),

    registerPush: build.mutation<void, { fid: string }>({
      query: (body) => ({ url: "notifications/push/register", method: "POST", body }),
      extraOptions: { background: true },
    }),

    unregisterPush: build.mutation<void, { fid: string }>({
      query: (body) => ({ url: "notifications/push/unregister", method: "POST", body }),
      extraOptions: { background: true },
    }),

    checkPush: build.mutation<{ registered: boolean }, { fid: string }>({
      query: (body) => ({ url: "notifications/push/check", method: "POST", body }),
      extraOptions: { background: true },
    }),

    /** Super users: how many people an announcement reaches now. */
    getAnnouncementAudience: build.query<AnnouncementAudience, void>({
      query: () => "admin/announcements/audience",
      keepUnusedDataFor: 0,
    }),

    /** Super users: a platform announcement (the sender's own bell gets it too). */
    sendAnnouncement: build.mutation<AnnouncementAudience, { input: AnnouncementInput; idempotencyKey: string }>({
      query: ({ input, idempotencyKey }) => ({
        url: "admin/announcements",
        method: "POST",
        body: input,
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      }),
      invalidatesTags: [notificationsTag],
    }),
  }),
});

export const {
  useGetNotificationsQuery,
  useMarkNotificationAsReadMutation,
  useMarkAllNotificationsAsReadMutation,
  useDeleteNotificationMutation,
  useClearNotificationsMutation,
  useGetAnnouncementAudienceQuery,
  useSendAnnouncementMutation,
} = notificationApi;
