"use client";

import { useDeferredValue, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { MessagesSquare, X } from "lucide-react";
import type { WhatsAppConversationDetail } from "@react-menu/contracts";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useLastValue } from "@/hooks/use-last-value";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useQueryParam } from "@/hooks/use-query-param";
import { ASSISTANT_NAME } from "@/lib/pipo";
import { cn } from "@/lib/utils";
import {
  type ConversationFilter,
  useGetConversationQuery,
  useGetConversationsQuery,
  useMarkConversationSeenMutation,
} from "@/redux/features/conversations/conversationsApi";
import { ConversationDetails } from "./components/conversation-details";
import { ConversationList } from "./components/conversation-list";
import { type ConversationPanel, ConversationRail } from "./components/conversation-rail";
import { ConversationThread } from "./components/conversation-thread";
import { CopilotPanel } from "./components/copilot-panel";

/** Realtime (`conversation.changed`) refreshes both; the poll only covers a dropped stream. */
const POLL_MS = 60_000;

const FILTERS: Record<string, ConversationFilter> = { esperando: "human", "nao-lidas": "unread" };
const filterParam = (filter: ConversationFilter) =>
  Object.entries(FILTERS).find(([, value]) => value === filter)?.[0] ?? null;

/** From here the side panel sits beside the chat; below, it slides over it. */
const WIDE = "(min-width: 1280px)";

const PANEL_TITLE: Record<ConversationPanel, string> = { contact: "Dados do contato", copilot: ASSISTANT_NAME };

/** The contact or Pipo, beside the conversation. */
function SidePanel({
  panel,
  storeId,
  conversation,
  onUse,
}: {
  panel: ConversationPanel;
  storeId: string;
  conversation: WhatsAppConversationDetail;
  onUse: (text: string) => void;
}) {
  return panel === "contact" ? (
    <ConversationDetails storeId={storeId} conversation={conversation} />
  ) : (
    <CopilotPanel key={conversation.id} storeId={storeId} conversation={conversation} onUse={onUse} />
  );
}

/**
 * Conversas (front of house; ADR 0030), an inbox like a help desk's: the
 * customers who wrote to the store's WhatsApp on the left, the open
 * conversation in the middle (answered from here, through the store's
 * number) and the customer on the right. The attendant pauses itself when a
 * person answers or the customer asks for one; the staff give it back.
 * The floating rail opens the contact or Pipo (a summary and answers to
 * start from) beside the chat, from `xl` as a column that closes, below as
 * a sheet. Drafts are kept per conversation while the page is open.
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

  // Undefined until someone picks: the contact is open on wide screens, nothing on the others.
  const wide = useMediaQuery(WIDE);
  const [chosen, setChosen] = useState<ConversationPanel | null>();
  const panel = chosen === undefined ? (wide ? "contact" : null) : chosen;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [focusSignal, setFocusSignal] = useState(0);
  const open = ready && conversation ? panel : null;
  // What the sheet shows while it slides closed (each value stable: a new object every render would loop).
  const sheetPanel = useLastValue(wide ? null : open);
  const sheetConversation = useLastValue(!wide && open ? conversation : undefined);

  const use = (id: string) => (text: string) => {
    setDrafts((current) => ({ ...current, [id]: text }));
    setFocusSignal((value) => value + 1);
    if (!wide) setChosen(null);
  };

  return (
    <div data-workspace className="flex h-[calc(100svh-3rem)] min-h-0 overflow-hidden border-t bg-background font-chat">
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
            rail={<ConversationRail panel={panel} onPanel={setChosen} />}
            draft={drafts[selected] ?? ""}
            onDraft={(text) => setDrafts((current) => ({ ...current, [selected]: text }))}
            focusSignal={focusSignal}
          />
          {wide && open && conversation && (
            <aside
              aria-label={PANEL_TITLE[open]}
              className="flex min-h-0 w-[21rem] shrink-0 flex-col border-l bg-background 2xl:w-[24rem]"
            >
              <div className="flex h-16 shrink-0 items-center gap-2 border-b px-4">
                <h2 className="flex-1 font-semibold">{PANEL_TITLE[open]}</h2>
                <Button variant="ghost" size="icon-sm" onClick={() => setChosen(null)} aria-label="Fechar painel">
                  <X />
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                <SidePanel panel={open} storeId={storeId} conversation={conversation} onUse={use(conversation.id)} />
              </div>
            </aside>
          )}
          <Sheet open={!wide && Boolean(open)} onOpenChange={(next) => !next && setChosen(null)}>
            <SheetContent side="right" className="w-full gap-0 overflow-y-auto font-chat sm:max-w-sm">
              <SheetHeader className="border-b">
                <SheetTitle>{sheetPanel ? PANEL_TITLE[sheetPanel] : null}</SheetTitle>
              </SheetHeader>
              {sheetPanel && sheetConversation && (
                <SidePanel
                  panel={sheetPanel}
                  storeId={storeId}
                  conversation={sheetConversation}
                  onUse={use(sheetConversation.id)}
                />
              )}
            </SheetContent>
          </Sheet>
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
