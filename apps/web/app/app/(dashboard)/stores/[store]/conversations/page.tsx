"use client";

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { MessagesSquare, X } from "lucide-react";
import { toast } from "sonner";
import type { WhatsAppConversationDetail, WhatsAppConversationSummary } from "@react-menu/contracts";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useLastValue } from "@/hooks/use-last-value";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useQueryParam } from "@/hooks/use-query-param";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { ASSISTANT_NAME } from "@/lib/pipo";
import { cn } from "@/lib/utils";
import {
  type ConversationFilter,
  useGetConversationQuery,
  useGetConversationsQuery,
  useMarkConversationSeenMutation,
  useMarkConversationUnreadMutation,
  useSetConversationArchivedMutation,
} from "@/redux/features/conversations/conversationsApi";
import { getErrorMessage } from "@/utils/get-error-message";
import { ConversationDetails } from "./components/conversation-details";
import { type ConversationAction, ConversationList } from "./components/conversation-list";
import { type ConversationPanel, ConversationRail } from "./components/conversation-rail";
import { ConversationThread } from "./components/conversation-thread";
import { CopilotPanel } from "./components/copilot-panel";

/** Realtime (`conversation.changed`) refreshes both; the poll only covers a dropped stream. */
const POLL_MS = 60_000;
const SEARCH_DEBOUNCE_MS = 350;
/** Conversations per "Carregar mais". */
const PAGE = 30;

const FILTERS: Record<string, ConversationFilter> = {
  esperando: "human",
  "nao-lidas": "unread",
  arquivadas: "archived",
};
const filterParam = (filter: ConversationFilter) =>
  Object.entries(FILTERS).find(([, value]) => value === filter)?.[0] ?? null;

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();

/**
 * What the list shows while the API answers a new filter or search: the
 * rows on screen narrowed the same way (no blank list, no flash of "Tudo
 * lido"). The API's answer replaces it a moment later.
 */
function narrowed(rows: WhatsAppConversationSummary[], filter: ConversationFilter, search: string) {
  const words = plain(search);
  const digits = search.replace(/\D/g, "");
  return rows.filter(
    (row) =>
      // A search finds archived ones too (the API's rule).
      (filter === "archived" ? row.archived : search !== "" || !row.archived) &&
      (filter !== "unread" || row.unread) &&
      (filter !== "human" || row.waiting) &&
      (!search ||
        plain(row.name ?? "").includes(words) ||
        (digits.length > 0 && row.phone.replace(/\D/g, "").includes(digits)))
  );
}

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
  // Asked once the typing pauses, not per letter.
  const query = useDebouncedValue(search.trim(), SEARCH_DEBOUNCE_MS);

  // The list grows by a page on "Carregar mais" (one cache entry, refreshed by realtime);
  // a new filter or search starts from one page again.
  const [perPage, setPerPage] = useState(PAGE);
  const [listKey, setListKey] = useState(`${filter}:${query}`);
  if (listKey !== `${filter}:${query}`) {
    setListKey(`${filter}:${query}`);
    setPerPage(PAGE);
  }
  const list = useGetConversationsQuery(
    { storeId, filter, search: query || undefined, perPage },
    { pollingInterval: POLL_MS, skipPollingIfUnfocused: true }
  );
  // The search the list on screen answers: from the first letter until the
  // API answers the new one, one steady skeleton (no flash per letter).
  const [answered, setAnswered] = useState(query);
  if (list.currentData && answered !== query) setAnswered(query);
  const searching = search.trim() !== query || (!list.currentData && query !== answered);
  // A new filter: the rows on screen narrowed to it until the API answers.
  const rows = list.currentData?.data ?? (list.data ? narrowed(list.data.data, filter, query) : undefined);
  const waiting = !list.currentData && list.isFetching;
  const detail = useGetConversationQuery(
    { storeId, id: selected ?? "" },
    { skip: !selected, pollingInterval: POLL_MS, skipPollingIfUnfocused: true }
  );
  const conversation = detail.currentData;

  // An unread conversation on screen is read when opened, and when the customer writes
  // while it is open. Not when it turns unread otherwise (marked so here, or by someone
  // else while it is open here): `seenFor` is the last message it was read up to.
  const [markSeen] = useMarkConversationSeenMutation();
  const openRow = list.currentData?.data.find((row) => row.id === selected);
  const unread = openRow?.unread ?? false;
  const lastMessage = openRow?.lastMessageAt;
  const ready = Boolean(selected && conversation?.id === selected);
  const seenFor = useRef<{ id: string; last: string | undefined } | null>(null);
  useEffect(() => {
    // Opened (again): read once more.
    seenFor.current = null;
  }, [selected]);
  useEffect(() => {
    if (!ready || !selected) return;
    const seen = seenFor.current;
    if (seen?.id === selected && seen.last === lastMessage) return;
    seenFor.current = { id: selected, last: lastMessage };
    if (unread) void markSeen({ storeId, id: selected });
  }, [storeId, selected, ready, unread, lastMessage, markSeen]);

  // A row's menu or the open conversation's: archiving or marking unread the one open
  // closes it first (open, it would be read again at once), like WhatsApp.
  const [markUnread] = useMarkConversationUnreadMutation();
  const [setArchived] = useSetConversationArchivedMutation();
  const act = (id: string, action: ConversationAction) => {
    if (id === selected && (action === "archive" || action === "unread")) setSelected(null);
    const failed = (error: unknown) => toast.error(getErrorMessage(error, "Não consegui mudar a conversa."));
    if (action === "read") void markSeen({ storeId, id });
    else if (action === "unread") void markUnread({ storeId, id }).unwrap().catch(failed);
    else {
      // What the panel showed: a message newer than that keeps it in the inbox.
      const seenUpTo =
        (id === conversation?.id ? conversation.lastInboundAt : undefined) ??
        rows?.find((row) => row.id === id)?.lastInboundAt;
      void setArchived({ storeId, id, action, seenUpTo })
        .unwrap()
        .then((summary) => {
          if (action !== "archive") return toast.success("Conversa de volta à lista");
          if (!summary.archived) {
            return toast.info("O cliente acabou de escrever", {
              description: "A conversa ficou na lista.",
            });
          }
          toast.success("Conversa arquivada", {
            description: "Ela volta para a lista quando o cliente escrever.",
            action: {
              label: "Desfazer",
              onClick: () => void setArchived({ storeId, id, action: "unarchive" }).unwrap().catch(failed),
            },
          });
        })
        .catch(failed);
    }
  };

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
    // `isolate`: the page's layers (the rail, sticky day labels) stay in its own stacking
    // context, under the header and what it opens (Pipo's notice, the bell).
    <div
      data-workspace
      className="isolate flex h-[calc(100svh-3rem)] min-h-0 overflow-hidden border-t bg-background font-chat"
    >
      <aside
        aria-label="Lista de conversas"
        className={cn(
          "flex min-h-0 w-full flex-col border-r lg:w-[22rem] lg:shrink-0 2xl:w-[24rem]",
          selected && "max-lg:hidden"
        )}
      >
        <ConversationList
          conversations={rows}
          meta={list.currentData?.meta ?? list.data?.meta}
          // Nothing narrowed to show yet: the skeleton, never a passing "Tudo lido".
          loading={list.isLoading || searching || (waiting && !rows?.length)}
          refreshing={waiting && !searching}
          failed={list.isError}
          onRetry={() => void list.refetch()}
          more={(list.data?.data.length ?? 0) < (list.data?.meta.total ?? 0)}
          loadingMore={waiting && perPage > PAGE}
          onMore={() => setPerPage((value) => value + PAGE)}
          filter={filter}
          onFilter={(next) => setFilterValue(filterParam(next))}
          search={search}
          onSearch={setSearch}
          selected={selected}
          onSelect={setSelected}
          onAction={act}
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
            // What is shown, not only chosen: nothing open while the conversation loads or failed.
            rail={<ConversationRail panel={open} onPanel={setChosen} />}
            onAction={(action) => act(selected, action)}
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
