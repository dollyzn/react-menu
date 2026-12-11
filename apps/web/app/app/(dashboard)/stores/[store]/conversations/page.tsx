"use client";

import { useDeferredValue, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { MessagesSquare } from "lucide-react";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { useQueryParam } from "@/hooks/use-query-param";
import { cn } from "@/lib/utils";
import {
  type ConversationFilter,
  useGetConversationQuery,
  useGetConversationsQuery,
  useMarkConversationSeenMutation,
} from "@/redux/features/conversations/conversationsApi";
import { ConversationDetails } from "./components/conversation-details";
import { ConversationList } from "./components/conversation-list";
import { ConversationThread } from "./components/conversation-thread";

/** Realtime (`conversation.changed`) refreshes both; the poll only covers a dropped stream. */
const POLL_MS = 60_000;

const FILTERS: Record<string, ConversationFilter> = { esperando: "human", "nao-lidas": "unread" };
const filterParam = (filter: ConversationFilter) =>
  Object.entries(FILTERS).find(([, value]) => value === filter)?.[0] ?? null;

/**
 * Conversas (front of house; ADR 0030), an inbox like a help desk's: the
 * customers who wrote to the store's WhatsApp on the left, the open
 * conversation in the middle (answered from here, through the store's
 * number) and the customer on the right. The attendant pauses itself when a
 * person answers or the customer asks for one; the staff give it back.
 */
export default function ConversationsPage() {
  const { store: storeId } = useParams<{ store: string }>();
  const [selected, setSelected] = useQueryParam("conversa");
  const [filterValue, setFilterValue] = useQueryParam("filtro");
  const filter = FILTERS[filterValue ?? ""] ?? "all";
  const [search, setSearch] = useState("");
  const query = useDeferredValue(search.trim());

  const list = useGetConversationsQuery(
    { storeId, filter, search: query || undefined },
    { pollingInterval: POLL_MS, skipPollingIfUnfocused: true }
  );
  const detail = useGetConversationQuery(
    { storeId, id: selected ?? "" },
    { skip: !selected, pollingInterval: POLL_MS, skipPollingIfUnfocused: true }
  );
  const conversation = detail.currentData;

  // An unread conversation on screen is read (also when the customer writes while it is open).
  const [markSeen] = useMarkConversationSeenMutation();
  const unread = list.currentData?.data.find((row) => row.id === selected)?.unread ?? false;
  const ready = Boolean(selected && conversation?.id === selected);
  useEffect(() => {
    if (ready && unread && selected) void markSeen({ storeId, id: selected });
  }, [storeId, selected, ready, unread, markSeen]);

  return (
    <div className="flex h-[calc(100svh-3rem)] min-h-0 overflow-hidden border-t bg-background font-chat">
      <aside
        aria-label="Lista de conversas"
        className={cn(
          "flex min-h-0 w-full flex-col border-r lg:w-[22rem] lg:shrink-0 2xl:w-[24rem]",
          selected && "max-lg:hidden"
        )}
      >
        <ConversationList
          conversations={list.currentData?.data}
          meta={list.currentData?.meta ?? list.data?.meta}
          loading={list.isLoading}
          failed={list.isError}
          onRetry={() => void list.refetch()}
          filter={filter}
          onFilter={(next) => setFilterValue(filterParam(next))}
          search={search}
          onSearch={setSearch}
          selected={selected}
          onSelect={(id) => setSelected(id)}
        />
      </aside>

      {selected ? (
        <>
          <ConversationThread
            key={selected}
            storeId={storeId}
            conversation={ready ? conversation : undefined}
            failed={detail.isError}
            onRetry={() => void detail.refetch()}
            onBack={() => setSelected(null)}
          />
          {ready && conversation && (
            <aside
              aria-label="Dados do cliente"
              className="hidden min-h-0 w-[20rem] shrink-0 overflow-y-auto border-l xl:block 2xl:w-[22rem]"
            >
              <ConversationDetails storeId={storeId} conversation={conversation} />
            </aside>
          )}
        </>
      ) : (
        <Empty className="hidden flex-1 rounded-none bg-muted/30 lg:flex">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MessagesSquare />
            </EmptyMedia>
            <EmptyTitle>Escolha uma conversa</EmptyTitle>
            <EmptyDescription>
              As mensagens do cliente, as respostas do atendimento e o pedido montado no chat aparecem aqui. Você
              responde daqui mesmo, pelo número da loja.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  );
}
