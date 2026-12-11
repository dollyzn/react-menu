"use client";

import { motion, useReducedMotion } from "motion/react";
import { Bot, Mic, ShoppingBag, UserRound } from "lucide-react";
import type { WhatsAppConversationSummary, WhatsAppConversationsMeta } from "@react-menu/contracts";
import { Icons } from "@/components/app/icons";
import { SearchInput } from "@/components/app/search-input";
import { plainWhatsApp } from "@/components/app/whatsapp/whatsapp-text";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useHydrated } from "@/hooks/use-hydrated";
import { useNow } from "@/hooks/use-now";
import { cn } from "@/lib/utils";
import type { ConversationFilter } from "@/redux/features/conversations/conversationsApi";
import { ConversationAvatar } from "./conversation-avatar";
import { listTime } from "./chat-time";

const FILTERS: { value: ConversationFilter; label: string; count?: keyof WhatsAppConversationsMeta }[] = [
  { value: "all", label: "Todas" },
  { value: "unread", label: "Não lidas", count: "unread" },
  { value: "human", label: "Esperando", count: "waiting" },
];

/** The inbox: search, filters with their counts, one row per customer (latest message first). */
export function ConversationList({
  conversations,
  meta,
  loading,
  failed,
  onRetry,
  filter,
  onFilter,
  search,
  onSearch,
  selected,
  onSelect,
}: {
  conversations: WhatsAppConversationSummary[] | undefined;
  meta: WhatsAppConversationsMeta | undefined;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  filter: ConversationFilter;
  onFilter: (filter: ConversationFilter) => void;
  search: string;
  onSearch: (search: string) => void;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <section aria-label="Lista de conversas" className="flex min-h-0 flex-col">
      <div className="flex flex-col gap-3 border-b p-3">
        <SearchInput
          value={search}
          onValueChange={onSearch}
          placeholder="Buscar por nome ou telefone"
          aria-label="Buscar conversas"
        />
        <ToggleGroup
          aria-label="Mostrar"
          value={[filter]}
          onValueChange={(next) => next[0] && onFilter(next[0] as ConversationFilter)}
          variant="outline"
          size="sm"
          spacing={0}
          className="w-full"
        >
          {FILTERS.map((option) => {
            const count = option.count ? meta?.[option.count] : undefined;
            return (
              <ToggleGroupItem key={option.value} value={option.value} className="flex-1 gap-1.5">
                {option.label}
                {count ? (
                  <span
                    className={cn(
                      "min-w-5 rounded-full px-1.5 text-xs tabular-nums",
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
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex flex-col gap-1 p-2">
            {[0, 1, 2, 3].map((key) => (
              <div key={key} className="flex items-center gap-3 p-2">
                <Skeleton className="size-11 rounded-full" />
                <div className="flex flex-1 flex-col gap-2">
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-3 w-4/5" />
                </div>
              </div>
            ))}
          </div>
        ) : failed ? (
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyTitle>Não consegui carregar as conversas</EmptyTitle>
            </EmptyHeader>
            <Button variant="outline" size="sm" onClick={onRetry}>
              Tentar de novo
            </Button>
          </Empty>
        ) : !conversations?.length ? (
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Icons.whatsapp />
              </EmptyMedia>
              <EmptyTitle>
                {search ? "Nada encontrado" : filter === "human" ? "Ninguém esperando" : filter === "unread" ? "Tudo lido" : "Nenhuma conversa ainda"}
              </EmptyTitle>
              <EmptyDescription>
                {search
                  ? "Tente outro nome ou os últimos dígitos do telefone."
                  : filter === "all"
                    ? "As conversas aparecem quando o atendimento automático está ligado (Loja › WhatsApp) e um cliente escreve."
                    : "Quando chegar uma, ela aparece aqui."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="flex flex-col p-1.5">
            {conversations.map((conversation) => (
              <motion.li
                key={conversation.id}
                layout={reduceMotion ? false : "position"}
                transition={{ type: "spring", stiffness: 500, damping: 40 }}
              >
                <ConversationRow
                  conversation={conversation}
                  active={conversation.id === selected}
                  onOpen={() => onSelect(conversation.id)}
                />
              </motion.li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

const FROM_PREFIX = { customer: "", bot: "Bot: ", staff: "Você: " } as const;

function ConversationRow({
  conversation,
  active,
  onOpen,
}: {
  conversation: WhatsAppConversationSummary;
  active: boolean;
  onOpen: () => void;
}) {
  const hydrated = useHydrated();
  const now = useNow(60_000);
  const waiting = conversation.state === "human";
  const unread = conversation.unread && !active;
  const audio = conversation.lastFrom === "customer" && conversation.lastText?.startsWith("🎤");
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active || undefined}
      className={cn(
        "flex w-full items-center gap-3 rounded-xl p-2.5 text-left transition-colors hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
        active && "bg-muted"
      )}
    >
      <ConversationAvatar name={conversation.name} waiting={waiting} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-baseline justify-between gap-2">
          <span className={cn("truncate", unread ? "font-semibold" : "font-medium")}>
            {conversation.name ?? conversation.phone}
          </span>
          <span className={cn("shrink-0 text-xs tabular-nums", unread ? "font-medium text-whatsapp" : "text-muted-foreground")}>
            {hydrated ? listTime(conversation.lastMessageAt, now) : null}
          </span>
        </span>
        <span className="flex items-center gap-2">
          <span className={cn("flex min-w-0 flex-1 items-center gap-1 text-sm", unread ? "text-foreground" : "text-muted-foreground")}>
            {audio && <Mic className="size-3.5 shrink-0" aria-hidden />}
            <span className="truncate">
              {conversation.lastText
                ? `${FROM_PREFIX[conversation.lastFrom ?? "customer"]}${plainWhatsApp(audio ? conversation.lastText.slice(2) : conversation.lastText)}`
                : "…"}
            </span>
          </span>
          {unread && (
            <span className="size-2.5 shrink-0 rounded-full bg-whatsapp">
              <span className="sr-only">Não lida</span>
            </span>
          )}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-1">
          {waiting ? (
            <Badge className="bg-warning/15 text-warning">
              <UserRound /> Esperando alguém
            </Badge>
          ) : (
            <Badge variant="secondary">
              <Bot /> Automático
            </Badge>
          )}
          {conversation.cartUnits > 0 && (
            <Badge variant="outline">
              <ShoppingBag /> {conversation.cartUnits} {conversation.cartUnits === 1 ? "item" : "itens"}
            </Badge>
          )}
        </span>
      </span>
    </button>
  );
}
