"use client";

import { useRouter } from "next/navigation";
import { parseISO } from "date-fns";
import { motion } from "motion/react-sync";
import { Check, Trash2 } from "lucide-react";
import type { Notification } from "@react-menu/contracts";
import { Button } from "@/components/ui/button";
import { shortAgo } from "@/lib/notification-time";
import { cn } from "@/lib/utils";
import {
  useDeleteNotificationMutation,
  useMarkNotificationAsReadMutation,
} from "@/redux/features/notification/notificationApi";
import { NOTIFICATION_CATEGORIES } from "./categories";

/** One notification in the bell: opens its link (read on the way), marks read, deletes. */
export function NotificationItem({ notification, onNavigate }: { notification: Notification; onNavigate: () => void }) {
  const router = useRouter();
  const [markAsRead] = useMarkNotificationAsReadMutation();
  const [remove] = useDeleteNotificationMutation();

  const unread = !notification.readAt;
  const category = NOTIFICATION_CATEGORIES[notification.category] ?? NOTIFICATION_CATEGORIES.system;
  const Icon = category.icon;

  const handleOpen = () => {
    if (unread) markAsRead(notification.id);
    if (notification.url) {
      onNavigate();
      router.push(notification.url);
    }
  };

  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.18 }}
      className="group/notification relative rounded-xl transition-colors hover:bg-muted/60 has-focus-visible:bg-muted/60"
    >
      {unread && <span aria-hidden className="absolute top-3 bottom-3 left-0 w-0.5 rounded-full bg-primary" />}
      <button
        type="button"
        onClick={handleOpen}
        className="flex w-full items-start gap-3 rounded-xl p-2.5 pr-20 text-left outline-none"
      >
        <span className={cn("mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl", category.tile)}>
          <Icon className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={cn("text-sm leading-snug text-pretty", unread ? "font-semibold" : "font-medium text-foreground/90")}>
            {notification.title}
            {unread && <span className="sr-only"> (não lida)</span>}
          </span>
          <span className="line-clamp-2 text-xs text-muted-foreground">{notification.body}</span>
        </span>
      </button>
      <div className="absolute top-2.5 right-2 flex items-center gap-0.5">
        <time
          dateTime={notification.createdAt}
          className="px-1 text-[11px] text-muted-foreground tabular-nums transition-opacity group-focus-within/notification:opacity-0 group-hover/notification:opacity-0 [@media(hover:none)]:hidden"
          title={parseISO(notification.createdAt).toLocaleString("pt-BR")}
        >
          {shortAgo(notification.createdAt)}
        </time>
        <span className="absolute right-0 flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within/notification:opacity-100 group-hover/notification:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:opacity-100">
          {unread && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Marcar como lida"
              onClick={() => markAsRead(notification.id)}
            >
              <Check />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            className="hover:text-destructive"
            aria-label="Excluir notificação"
            onClick={() => remove(notification.id)}
          >
            <Trash2 />
          </Button>
        </span>
      </div>
    </motion.li>
  );
}

