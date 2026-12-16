/**
 * The notifications' cache tags (one place, like `catalogTags`): the bell's
 * list (the realtime hook invalidates it) and the person's preferences.
 */

/** The bell's list and its unread count. */
export const notificationsTag = { type: "Notification" as const, id: "LIST" };

/** Configurações > Notificações. */
export const notificationPreferencesTag = { type: "NotificationPreferences" as const, id: "MINE" };
