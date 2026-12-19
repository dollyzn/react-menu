"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react-sync";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Bot,
  ChevronDown,
  Mail,
  MailOpen,
  MessageSquare,
  Mic,
  ShoppingBag,
  UserRound,
} from "lucide-react";
import type { WhatsAppConversationSummary, WhatsAppConversationsMeta } from "@react-menu/contracts";
import { Icons } from "@/components/app/icons";
import { SearchInput } from "@/components/app/search-input";
import { plainWhatsApp } from "@/components/app/whatsapp/whatsapp-text";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useHydrated } from "@/hooks/use-hydrated";
import { useNow } from "@/hooks/use-now";
import { cn } from "@/lib/utils";
import { useAppSelector } from "@/redux/hooks";
import type { ConversationFilter } from "@/redux/features/conversations/conversationsApi";
import { ConversationAvatar } from "./conversation-avatar";
import { listTime, waitingFor } from "./chat-time";

/** What a row's menu does (the page runs it: the open conversation closes first). */
export type ConversationAction = "archive" | "unarchive" | "unread" | "read";

/** A row's actions, the same in its chevron's menu and on a right click. */
function rowActions(conversation: WhatsAppConversationSummary) {
  return [
    conversation.unread
      ? { action: "read" as const, icon: MailOpen, label: "Marcar como lida" }
      : { action: "unread" as const, icon: Mail, label: "Marcar como não lida" },
    conversation.archived
      ? { action: "unarchive" as const, icon: ArchiveRestore, label: "Desarquivar" }
      : { action: "archive" as const, icon: Archive, label: "Arquivar" },
  ];
}

const FILTERS: { value: ConversationFilter; label: string; count?: keyof WhatsAppConversationsMeta }[] = [
  { value: "all", label: "Todas" },
  { value: "unread", label: "Não lidas", count: "unread" },
  { value: "human", label: "Esperando", count: "waiting" },
];

const SPRING = { type: "spring", stiffness: 520, damping: 40 } as const;

/**
 * The inbox: search, the filters with their counts (a pill sliding between
 * them), one row per customer, the latest message first. What is on screen
 * stays while the next filter or search loads (the page narrows it at
 * once); a thin bar says it is being read again.
 */
export function ConversationList({
  conversations,
  meta,
  loading,
  refreshing,
  failed,
  onRetry,
  more,
  loadingMore,
  onMore,
  filter,
  onFilter,
  search,
  onSearch,
  selected,
  onSelect,
  onAction,
}: {
  conversations: WhatsAppConversationSummary[] | undefined;
  meta: WhatsAppConversationsMeta | undefined;
  loading: boolean;
  /** Read again for the filter or search now on screen. */
  refreshing: boolean;
  failed: boolean;
  onRetry: () => void;
  /** Older conversations past the ones listed. */
  more: boolean;
  loadingMore: boolean;
  onMore: () => void;
  filter: ConversationFilter;
  onFilter: (filter: ConversationFilter) => void;
  search: string;
  onSearch: (search: string) => void;
  selected: string | null;
  onSelect: (id: string) => void;
  onAction: (id: string, action: ConversationAction) => void;
}) {
  const reduceMotion = useReducedMotion();
  const archive = filter === "archived";
  return (
    <section aria-label="Lista de conversas" className="flex min-h-0 flex-col">
      <div className="relative flex flex-col gap-2.5 border-b px-3 pt-3 pb-2.5">
        <SearchInput
          value={search}
          onValueChange={onSearch}
          placeholder="Buscar por nome ou telefone"
          aria-label="Buscar conversas"
          wrapperClassName="w-full"
          className="h-10 rounded-full border-transparent bg-muted/70 shadow-none transition-colors focus-visible:border-ring focus-visible:bg-background dark:bg-muted/50"
        />
        {archive ? (
          <div className="flex h-10 items-center gap-2">
            <Button variant="ghost" size="icon-sm" onClick={() => onFilter("all")} aria-label="Voltar para as conversas">
              <ArrowLeft />
            </Button>
            <h2 className="font-semibold">Arquivadas</h2>
          </div>
        ) : (
          <ToggleGroup
            aria-label="Mostrar"
            spacing={0}
            value={[filter]}
            // One filter is always on: pressing the open one again keeps it.
            onValueChange={(value) => value[0] && onFilter(value[0] as ConversationFilter)}
            className="w-full rounded-full bg-muted/70 p-1 dark:bg-muted/50"
          >
            {FILTERS.map((option) => {
              const on = filter === option.value;
              const count = option.count ? meta?.[option.count] : undefined;
              return (
                <ToggleGroupItem
                  key={option.value}
                  value={option.value}
                  className={cn(
                    "relative h-8 flex-1 gap-1.5 rounded-full! bg-transparent! px-2 hover:bg-transparent",
                    on ? "text-foreground" : "text-muted-foreground"
                  )}
                >
                  {on && (
                    <motion.span
                      layoutId="conversation-filter"
                      transition={reduceMotion ? { duration: 0 } : SPRING}
                      className="absolute inset-0 rounded-full bg-background shadow-sm ring-1 ring-black/5 dark:bg-accent dark:ring-white/5"
                    />
                  )}
                  <span className="relative">{option.label}</span>
                  {count ? (
                    <span
                      className={cn(
                        "relative min-w-5 rounded-full px-1.5 text-xs font-semibold tabular-nums",
                        option.value === "human" ? "bg-warning/15 text-warning" : "bg-whatsapp/15 text-whatsapp"
                      )}
                    >
                      {count}
                    </span>
                  ) : null}
                </ToggleGroupItem>
              );
            })}
          </ToggleGroup>
        )}
        {/* Read again for what is now asked: the rows on screen stay meanwhile. */}
        <div
          aria-hidden
          className={cn(
            "absolute inset-x-0 -bottom-px h-0.5 overflow-hidden transition-opacity duration-300",
            refreshing ? "opacity-100" : "opacity-0"
          )}
        >
          <div className="h-full w-full origin-left animate-progress bg-whatsapp/70 motion-reduce:animate-none" />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto" aria-busy={refreshing || loading}>
        {/* WhatsApp's "Arquivadas" row: only in the whole inbox, while there are some. */}
        {filter === "all" && !search && Boolean(meta?.archived) && (
          <button
            type="button"
            onClick={() => onFilter("archived")}
            className="mx-1.5 mt-1.5 flex w-[calc(100%-0.75rem)] items-center gap-3 rounded-2xl px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <span className="flex size-12 shrink-0 items-center justify-center text-whatsapp">
              <Archive className="size-5" aria-hidden />
            </span>
            <span className="flex-1 font-medium">Arquivadas</span>
            <span className="text-xs font-semibold text-whatsapp tabular-nums">{meta?.archived}</span>
          </button>
        )}
        {loading ? (
          <div className="flex flex-col gap-1 p-2">
            {[0, 1, 2, 3, 4].map((key) => (
              <div key={key} className="flex items-center gap-3 p-2">
                <Skeleton className="size-12 rounded-full" />
                <div className="flex flex-1 flex-col gap-2">
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-3 w-4/5" />
                </div>
              </div>
            ))}
          </div>
        ) : failed && !conversations ? (
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyTitle>Não consegui carregar as conversas</EmptyTitle>
            </EmptyHeader>
            <Button variant="outline" size="sm" onClick={onRetry}>
              Tentar de novo
            </Button>
          </Empty>
        ) : !conversations?.length ? (
          <motion.div
            key={`${filter}:${search ? "search" : ""}`}
            // A fade only: moving it would overflow the list for a moment (a passing scrollbar).
            initial={reduceMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            className="h-full"
          >
            <Empty className="h-full">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Icons.whatsapp />
                </EmptyMedia>
                <EmptyTitle>
                  {search
                    ? "Nada encontrado"
                    : archive
                      ? "Nenhuma conversa arquivada"
                      : filter === "human"
                      ? "Ninguém esperando"
                      : filter === "unread"
                        ? "Tudo lido"
                        : "Nenhuma conversa ainda"}
                </EmptyTitle>
                <EmptyDescription>
                  {search
                    ? "Tente outro nome ou os últimos dígitos do telefone."
                    : archive
                      ? "Arquive pelo menu de uma conversa para tirá-la da lista. Ela volta quando o cliente escrever."
                      : filter === "all"
                      ? "As conversas aparecem quando o atendimento automático está ligado (Loja › WhatsApp) e um cliente escreve."
                      : "Quando chegar uma, ela aparece aqui."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </motion.div>
        ) : (
          <ul className="flex flex-col gap-0.5 p-1.5">
            <AnimatePresence initial={false} mode="popLayout">
              {conversations.map((conversation) => (
                <motion.li
                  key={conversation.id}
                  layout={reduceMotion ? false : "position"}
                  initial={reduceMotion ? false : { opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reduceMotion ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.98 }}
                  transition={SPRING}
                >
                  <ConversationRow
                    conversation={conversation}
                    active={conversation.id === selected}
                    onOpen={() => onSelect(conversation.id)}
                    onAction={(action) => onAction(conversation.id, action)}
                  />
                </motion.li>
              ))}
            </AnimatePresence>
            {more && (
              <li className="flex justify-center p-2">
                <Button variant="ghost" size="sm" loading={loadingMore} onClick={onMore}>
                  Carregar mais
                </Button>
              </li>
            )}
          </ul>
        )}
      </div>
    </section>
  );
}

function ConversationRow({
  conversation,
  active,
  onOpen,
  onAction,
}: {
  conversation: WhatsAppConversationSummary;
  active: boolean;
  onOpen: () => void;
  onAction: (action: ConversationAction) => void;
}) {
  const hydrated = useHydrated();
  const now = useNow(60_000);
  const me = useAppSelector((state) => state.auth.user?.id);
  // "Você:" only to whoever wrote it; another member's reply reads "Equipe:".
  const author =
    conversation.lastFrom === "staff" ? (conversation.lastAuthorId === me ? "Você: " : "Equipe: ") : "";
  const waiting = conversation.waiting;
  const withTeam = conversation.state === "human" && !waiting;
  const unread = conversation.unread && !active;
  const who = conversation.name ?? conversation.phone;
  const audio = conversation.lastFrom === "customer" && conversation.lastText?.startsWith("🎤");
  const actions = rowActions(conversation);
  return (
    // The row and its menu are siblings (a button can't hold another); the menu shows on
    // hover or focus, and always on touch screens, like WhatsApp's chevron. A right click
    // anywhere on the row opens the same actions.
    <ContextMenu>
      <ContextMenuTrigger className="group/row relative select-auto">
        <button
          type="button"
          onClick={onOpen}
          aria-current={active || undefined}
          className={cn(
            "relative flex w-full items-center gap-3 overflow-hidden rounded-2xl px-2.5 py-2.5 text-left pointer-coarse:pr-10 transition-colors hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
            active && "bg-muted hover:bg-muted"
          )}
        >
          {/* The open one: a bar in WhatsApp's green on its edge. */}
          <span
            aria-hidden
            className={cn(
              // The row's whole height, cut by its rounded corners (like an embed's edge).
              "absolute inset-y-0 left-0 w-1 bg-whatsapp transition-[opacity,transform] duration-200 motion-reduce:transition-none",
              active ? "translate-x-0 opacity-100" : "-translate-x-full opacity-0"
            )}
          />
          <ConversationAvatar name={conversation.name} waiting={waiting} className="size-12" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex items-baseline justify-between gap-2">
              <span className={cn("truncate", unread ? "font-semibold" : "font-medium")}>
                {conversation.name ?? conversation.phone}
              </span>
              <span
                className={cn(
                  "shrink-0 text-xs tabular-nums",
                  unread ? "font-semibold text-whatsapp" : "text-muted-foreground"
                )}
              >
                {hydrated ? listTime(conversation.lastMessageAt, now) : null}
              </span>
            </span>
            <span className="flex items-center gap-2">
              <span
                className={cn(
                  "flex min-w-0 flex-1 items-center gap-1 text-sm",
                  unread ? "text-foreground" : "text-muted-foreground"
                )}
              >
                {conversation.lastFrom === "bot" && (
                  <>
                    <Bot className="size-3.5 shrink-0 opacity-70" aria-hidden />
                    <span className="sr-only">Bot: </span>
                  </>
                )}
                {audio && <Mic className="size-3.5 shrink-0" aria-hidden />}
                <span className="truncate">
                  {conversation.lastText
                    ? `${author}${plainWhatsApp(audio ? conversation.lastText.slice(2) : conversation.lastText)}`
                    : "…"}
                </span>
              </span>
              {unread && (
                // The menu's chevron takes its place while the pointer is on the row.
                // Only while the chevron shows: focus left on it after its menu closed keeps the dot.
                <span className="size-2.5 shrink-0 rounded-full bg-whatsapp shadow-[0_0_0_3px] shadow-whatsapp/15 transition-[opacity,scale] duration-200 ease-out group-hover/row:scale-50 group-hover/row:opacity-0 group-has-[[data-row-menu]:focus-visible]/row:scale-50 group-has-[[data-row-menu]:focus-visible]/row:opacity-0 group-has-[[data-row-menu][data-popup-open]]/row:scale-50 group-has-[[data-row-menu][data-popup-open]]/row:opacity-0 motion-reduce:transition-none">
                  <span className="sr-only">Não lida</span>
                </span>
              )}
            </span>
            {(waiting || withTeam || conversation.cartUnits > 0 || conversation.archived) && (
              <span className="mt-1 flex flex-wrap items-center gap-1">
                {conversation.archived && (
                  // Found by a search: it is still in the archive.
                  <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                    <Archive className="size-3" aria-hidden /> Arquivada
                  </span>
                )}
                {waiting && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-warning/12 px-2 py-0.5 text-xs font-medium text-warning">
                    <UserRound className="size-3" aria-hidden /> Esperando
                    {hydrated && conversation.waitingSince ? ` há ${waitingFor(conversation.waitingSince, now)}` : " alguém"}
                  </span>
                )}
                {withTeam && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                    <UserRound className="size-3" aria-hidden /> Com a equipe
                  </span>
                )}
                {conversation.cartUnits > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                    <ShoppingBag className="size-3" aria-hidden /> {conversation.cartUnits}{" "}
                    {conversation.cartUnits === 1 ? "item" : "itens"} no carrinho
                  </span>
                )}
              </span>
            )}
          </span>
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                data-row-menu
                // Slides in from the side and fades, like WhatsApp's chevron; out the same way.
                className="absolute top-8 right-2.5 translate-x-2 scale-90 rounded-full bg-background opacity-0 shadow-xs transition-[opacity,translate,scale] duration-200 ease-out group-hover/row:translate-x-0 group-hover/row:scale-100 group-hover/row:opacity-100 focus-visible:translate-x-0 focus-visible:scale-100 focus-visible:opacity-100 data-popup-open:translate-x-0 data-popup-open:scale-100 data-popup-open:opacity-100 motion-reduce:transition-none pointer-coarse:translate-x-0 pointer-coarse:scale-100 pointer-coarse:opacity-100"
              />
            }
            aria-label={`Ações da conversa com ${who}`}
          >
            <ChevronDown className="transition-transform duration-200 group-data-popup-open/button:rotate-180" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-48">
            {actions.map(({ action, icon: Icon, label }) => (
              <DropdownMenuItem key={action} onClick={() => onAction(action)}>
                <Icon /> {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-48">
        <ContextMenuItem onClick={onOpen}>
          <MessageSquare /> Abrir conversa
        </ContextMenuItem>
        {actions.map(({ action, icon: Icon, label }) => (
          <ContextMenuItem key={action} onClick={() => onAction(action)}>
            <Icon /> {label}
          </ContextMenuItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
}
