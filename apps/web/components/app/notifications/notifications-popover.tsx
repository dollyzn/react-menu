"use client";

import { useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react-sync";
import { Bell, CheckCheck, MoreHorizontal, RotateCw, Settings2, Trash2 } from "lucide-react";
import type { Notification, NotificationCategory } from "@react-menu/contracts";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AlertDialogDestructive } from "@/components/app/alert-dialog-destructive";
import { useNotificationsRealtime } from "@/hooks/use-notifications-realtime";
import { dayGroup } from "@/lib/notification-time";
import { useAppSelector } from "@/redux/hooks";
import {
  useClearNotificationsMutation,
  useGetNotificationsQuery,
  useMarkAllNotificationsAsReadMutation,
} from "@/redux/features/notification/notificationApi";
import { CATEGORY_ORDER, NOTIFICATION_CATEGORIES } from "./categories";
import { NotificationItem } from "./notification-item";
import { EmptyState, NotificationSkeleton } from "./notification-states";
import { PushFooter } from "./push-footer";

type Filter = "all" | "unread" | NotificationCategory;

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "Todas" },
  { value: "unread", label: "Não lidas" },
  ...CATEGORY_ORDER.map((value) => ({ value, label: NOTIFICATION_CATEGORIES[value].label })),
];

export function NotificationsPopover() {
  const userId = useAppSelector((state) => state.auth.user?.id);
  useNotificationsRealtime(userId);

  const { data, isLoading, isError, refetch } = useGetNotificationsQuery();
  const [markAllAsRead] = useMarkAllNotificationsAsReadMutation();
  const [clearAll, { isLoading: isClearing }] = useClearNotificationsMutation();

  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [confirmClear, setConfirmClear] = useState(false);

  const notifications = data?.data ?? [];
  const unreadCount = data?.meta.unreadCount ?? 0;
  const visible = notifications.filter((notification) =>
    filter === "all" ? true : filter === "unread" ? !notification.readAt : notification.category === filter
  );
  // Day groups in list order.
  const groups: { label: string; items: Notification[] }[] = [];
  for (const notification of visible) {
    const label = dayGroup(notification.createdAt);
    const last = groups.at(-1);
    if (last?.label === label) last.items.push(notification);
    else groups.push({ label, items: [notification] });
  }

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <Tooltip>
          <TooltipTrigger
            render={
              <PopoverTrigger
                render={
                  <Button
                    size="icon"
                    variant="ghost"
                    className="relative rounded-full text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
                    aria-label={
                      unreadCount > 0 ? `Notificações (${unreadCount} não ${unreadCount === 1 ? "lida" : "lidas"})` : "Notificações"
                    }
                  />
                }
              />
            }
          >
            <Bell className="size-4.5" />
            <AnimatePresence>
              {unreadCount > 0 && (
                <motion.span
                  initial={{ opacity: 0, scale: 0.6 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.6 }}
                  className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary-foreground px-1 text-[10px] font-bold text-primary tabular-nums ring-2 ring-primary"
                  aria-hidden
                >
                  {unreadCount > 9 ? "9+" : unreadCount}
                </motion.span>
              )}
            </AnimatePresence>
          </TooltipTrigger>
          <TooltipContent side="bottom">Notificações</TooltipContent>
        </Tooltip>

        <PopoverContent align="end" initialFocus={false} className="w-[min(400px,calc(100vw-1.5rem))] gap-0 overflow-hidden p-0">
          <header className="flex items-center gap-2 border-b px-4 py-3">
            <div className="min-w-0 flex-1">
              <h3 className="text-base font-semibold">Notificações</h3>
              <p className="text-xs text-muted-foreground">
                {unreadCount > 0
                  ? `${unreadCount} não ${unreadCount === 1 ? "lida" : "lidas"}`
                  : notifications.length > 0
                    ? "Tudo em dia"
                    : "Os avisos da sua equipe e das lojas"}
              </p>
            </div>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Marcar todas como lidas"
                    disabled={unreadCount === 0}
                    onClick={() => markAllAsRead()}
                  />
                }
              >
                <CheckCheck />
              </TooltipTrigger>
              <TooltipContent side="bottom">Marcar todas como lidas</TooltipContent>
            </Tooltip>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label="Mais opções de notificações" />}>
                <MoreHorizontal />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  render={<Link href="/app/settings#notificacoes" onClick={() => setOpen(false)} />}
                >
                  <Settings2 /> Preferências de notificação
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  disabled={notifications.length === 0}
                  onClick={() => setConfirmClear(true)}
                >
                  <Trash2 /> Limpar todas
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </header>

          <div className="border-b px-3 py-2">
            <ToggleGroup
              aria-label="Filtrar notificações"
              value={[filter]}
              onValueChange={(value) => value[0] && setFilter(value[0] as Filter)}
              className="flex w-full gap-1 overflow-x-auto [scrollbar-width:none]"
            >
              {FILTERS.map((option) => (
                <ToggleGroupItem
                  key={option.value}
                  value={option.value}
                  size="sm"
                  className="h-7 shrink-0 rounded-full px-3 text-xs data-[pressed]:bg-primary data-[pressed]:text-primary-foreground"
                >
                  {option.label}
                  {option.value === "unread" && unreadCount > 0 && (
                    <span className="ml-1 tabular-nums opacity-80">{unreadCount}</span>
                  )}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>

          {isLoading ? (
            <NotificationSkeleton />
          ) : isError ? (
            <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
              <p className="text-sm text-muted-foreground">Não foi possível carregar as notificações.</p>
              <Button variant="outline" size="sm" onClick={() => refetch()}>
                <RotateCw /> Tentar novamente
              </Button>
            </div>
          ) : visible.length > 0 ? (
            // A plain scroller: a ScrollArea needs a fixed height, and the list grows up to a max.
            <div className="max-h-[min(26rem,60svh)] overflow-y-auto overscroll-contain">
              <div className="pb-2">
                {groups.map((group) => (
                  <section key={group.label} aria-label={group.label}>
                    <h4 className="sticky top-0 z-10 bg-popover/95 px-4 pt-3 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase backdrop-blur">
                      {group.label}
                    </h4>
                    <ul className="flex flex-col px-2">
                      <AnimatePresence initial={false}>
                        {group.items.map((notification) => (
                          <NotificationItem
                            key={notification.id}
                            notification={notification}
                            onNavigate={() => setOpen(false)}
                          />
                        ))}
                      </AnimatePresence>
                    </ul>
                  </section>
                ))}
              </div>
            </div>
          ) : (
            <EmptyState unread={filter === "unread"} />
          )}

          <PushFooter onNavigate={() => setOpen(false)} />
        </PopoverContent>
      </Popover>

      <AlertDialogDestructive
        open={confirmClear}
        onOpenChange={setConfirmClear}
        loading={isClearing}
        title="Limpar notificações"
        description="Todas as suas notificações serão excluídas. Esta ação não pode ser desfeita."
        confirmLabel="Limpar"
        onConfirm={async () => {
          await clearAll();
          setConfirmClear(false);
        }}
      />
    </>
  );
}
