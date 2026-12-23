"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { History, RotateCw, Settings2, SquarePen, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { AlertDialogDestructive } from "@/components/app/alert-dialog-destructive";
import { useLastValue } from "@/hooks/use-last-value";
import { SheetClose, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { AssistantEffort, AssistantMessageFeedback } from "@react-menu/contracts";
import { useAppSelector } from "@/redux/hooks";
import {
  type AssistantUIMessage,
  conversationIsStale,
  pageOf,
  readAssistantPrefs,
  writeAssistantPrefs,
} from "@/lib/assistant";
import { randomId } from "@/lib/idempotency";
import { timeAgo } from "@/lib/relative-time";
import {
  useDeleteAssistantConversationMutation,
  useGetAssistantConversationsQuery,
  useGetAssistantStatusQuery,
  useLazyGetAssistantConversationQuery,
} from "@/redux/features/assistant/assistantApi";
import { ASSISTANT_NAME, PIPO_MOOD_LABELS, type PipoMood } from "@/lib/pipo";
import { type AnswerOutcome, AssistantChat } from "./assistant-chat";
import { PIPO_CORNER, PIPO_STAGE, PipoFigure } from "./pipo-avatar";

type Conversation = {
  id: string;
  messages: AssistantUIMessage[];
  /** The person's 👍/👎, by message id. */
  feedback?: Record<string, AssistantMessageFeedback>;
  question?: string;
  /** Last used (an answer, or opened from the history): left long enough, the sheet opens a new one. */
  activeAt?: number;
};

const openedAt = () => Date.now();

const newConversation = (question?: string): Conversation => ({ id: randomId(), messages: [], question });

/** A question for the sheet ("Perguntar ao Pipo"): a new id is a new question. */
export type Ask = { id: number; text: string };

/** The sheet: the conversation, its header and the history. */
export function AssistantSheet({
  storeId,
  role,
  shown,
  ask,
  mood: chatMood,
  onMoodChange,
  onAnswered,
  onClose,
}: {
  storeId: string;
  role: "manager" | "attendant" | "kitchen" | null;
  /**
   * The sheet is on screen: open, or still sliding closed. Closed, it stays
   * mounted and Pipo stops moving: only once it is gone, so he never snaps to
   * the still pose (looking straight) while it leaves.
   */
  shown: boolean;
  /** The newest "Perguntar ao Pipo": asked in a new conversation once the chat is up. */
  ask: Ask | null;
  /** Pipo's face in the chat (kept by the panel: the header's button shows it too). */
  mood: PipoMood;
  onMoodChange: (mood: PipoMood, answering: boolean) => void;
  /** An answer ended (the button marks it when the sheet is closed). */
  onAnswered: (outcome: AnswerOutcome, text: string) => void;
  /** Going to the settings closes the sheet (the page is behind it). */
  onClose: () => void;
}) {
  const pathname = usePathname();
  const page = pageOf(pathname, useSearchParams().get("aba"));
  const storeName = useAppSelector((state) => state.auth.user?.stores.find((store) => store.id === storeId)?.name);
  // Per person and store: on a shared device, the next one to sign in never
  // gets the last one's conversation.
  const userId = useAppSelector((state) => state.auth.user?.id);
  const prefsScope = `${userId ?? "anon"}:${storeId}`;
  const status = useGetAssistantStatusQuery(storeId);
  const conversations = useGetAssistantConversationsQuery(storeId, { skip: !status.data?.enabled });
  const [loadConversation, loading] = useLazyGetAssistantConversationQuery();
  const [deleteConversation] = useDeleteAssistantConversationMutation();
  // Remembered on this browser per store: the model, the mode and the open
  // conversation (back after a reload). A model the store stopped offering
  // falls back to its default.
  // A conversation left over 3 hours ago or on another business day isn't
  // restored: each question would carry all of it again (it stays in the history).
  const [prefs] = useState(() => {
    const saved = readAssistantPrefs(prefsScope);
    return conversationIsStale(saved.conversationAt) ? { ...saved, conversationId: null } : saved;
  });
  const [conversation, setConversation] = useState<Conversation>(newConversation);
  const [restoring, setRestoring] = useState(Boolean(prefs.conversationId));
  const [chosenModel, setChosenModelState] = useState<string | null>(prefs.model ?? null);
  const [effort, setEffortState] = useState<AssistantEffort>(prefs.effort ?? "fast");
  const setChosenModel = (id: string) => {
    setChosenModelState(id);
    writeAssistantPrefs(prefsScope, { model: id });
  };
  const setEffort = (value: AssistantEffort) => {
    setEffortState(value);
    writeAssistantPrefs(prefsScope, { effort: value });
  };
  const startConversation = (next: Conversation) => {
    setConversation(next);
    writeAssistantPrefs(prefsScope, {
      conversationId: next.messages.length ? next.id : null,
      conversationAt: next.activeAt ? new Date(next.activeAt).toISOString() : null,
    });
  };

  useEffect(() => {
    if (!prefs.conversationId) return;
    let cancelled = false;
    loadConversation({ storeId, id: prefs.conversationId })
      .unwrap()
      .then((detail) => {
        if (cancelled) return;
        // The latest of this browser's use (opened from the history counts) and
        // the API's (asked on another device); saved before the panel kept the time, only the API's.
        if (conversationIsStale([prefs.conversationAt, detail.updatedAt])) {
          writeAssistantPrefs(prefsScope, { conversationId: null, conversationAt: null });
          return;
        }
        setConversation({
          id: detail.id,
          messages: detail.messages as AssistantUIMessage[],
          feedback: detail.feedback,
          activeAt: Math.max(Date.parse(detail.updatedAt), Date.parse(prefs.conversationAt ?? "") || 0),
        });
      })
      // Gone (deleted, another device): a new one.
      .catch(() => writeAssistantPrefs(prefsScope, { conversationId: null }))
      .finally(() => !cancelled && setRestoring(false));
    return () => {
      cancelled = true;
    };
  }, [loadConversation, prefs.conversationAt, prefs.conversationId, prefsScope, storeId]);
  const models = status.data?.models ?? [];
  const model = models.some((item) => item.id === chosenModel) ? chosenModel : (status.data?.defaultModel ?? null);
  const manager = role === "manager";
  const off = Boolean(status.data && !status.data.enabled);
  const loadingChat = status.isLoading || restoring;
  const mood: PipoMood = status.isError && !status.data ? "error" : off ? "sleeping" : loadingChat ? "searching" : chatMood;
  // A question from elsewhere in the panel: a new conversation once the chat
  // can take it (after a remembered one is restored, not replaced by it).
  const [askedId, setAskedId] = useState(0);
  const forgetQuestion = useCallback(() => setConversation((current) => ({ ...current, question: undefined })), []);
  if (ask && ask.id !== askedId && !loadingChat && status.data?.enabled) {
    setAskedId(ask.id);
    setConversation(newConversation(ask.text));
  }
  // The header's spot for Pipo: the chat puts him there (a portal) once the
  // conversation starts; while it loads he waits there himself.
  const [corner, setCorner] = useState<HTMLElement | null>(null);
  // Opened again after the conversation was left long enough (the panel
  // stays mounted all day): a new one. Not while a question waits to be asked.
  const [wasShown, setWasShown] = useState(shown);
  if (shown !== wasShown) {
    setWasShown(shown);
    if (shown && !conversation.question && conversationIsStale(conversation.activeAt)) setConversation(newConversation());
  }

  const openConversation = async (id: string) => {
    try {
      const detail = await loadConversation({ storeId, id }).unwrap();
      startConversation({
        id,
        messages: detail.messages as AssistantUIMessage[],
        feedback: detail.feedback,
        // Opened on purpose: it counts as used now, however old.
        activeAt: openedAt(),
      });
    } catch {
      toast.error("Não foi possível abrir a conversa.");
    }
  };

  // Asked first (a tap beside the row is easy on a phone); the dialog keeps
  // its title while it closes.
  const [removing, setRemoving] = useState<{ id: string; title: string } | null>(null);
  const shownRemoving = useLastValue(removing);
  const [deleting, setDeleting] = useState(false);
  const remove = async (id: string) => {
    setDeleting(true);
    try {
      await deleteConversation({ storeId, id }).unwrap();
      if (id === conversation.id) startConversation(newConversation());
      toast.success("Conversa apagada");
      setRemoving(null);
    } catch {
      // baseApi shows the API's answer.
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-3">
        {/* Pipo's spot: closed while he is on the stage, it opens as he lands
            and the title slides aside (and back as he leaves). */}
        <span
          ref={setCorner}
          className="-mr-2 flex h-10 w-0 shrink-0 transition-[width,margin] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] has-[*]:mr-0 has-[*]:w-10 motion-reduce:transition-none"
        >
          {loadingChat && <PipoFigure size={PIPO_CORNER} mood={mood} paused={!shown} />}
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <SheetTitle className="flex items-center gap-2 text-base">
            {ASSISTANT_NAME}
            <span className="sr-only">, o assistente da loja ({PIPO_MOOD_LABELS[mood]})</span>
            <Badge variant="secondary" className="max-sm:hidden">
              Beta
            </Badge>
          </SheetTitle>
          <SheetDescription className="truncate text-xs">
            {storeName ?? "Pergunte sobre a loja"}
          </SheetDescription>
        </div>
        {status.data?.enabled && (
          <>
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Conversas anteriores" />} />}>
                  {loading.isFetching ? <Spinner /> : <History />}
                </TooltipTrigger>
                <TooltipContent>Conversas anteriores</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end" className="max-h-96 min-w-72 max-w-80">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Suas conversas nesta loja</DropdownMenuLabel>
                  {(conversations.data ?? []).length === 0 && (
                    <p className="px-2 py-3 text-sm text-muted-foreground">Nenhuma conversa ainda.</p>
                  )}
                  {(conversations.data ?? []).map((row) => (
                    <DropdownMenuItem key={row.id} className="group/row items-start gap-2" onClick={() => void openConversation(row.id)}>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate">{row.title}</span>
                        <span className="text-xs text-muted-foreground">{timeAgo(row.updatedAt)}</span>
                      </span>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Apagar "${row.title}"`}
                        className="opacity-60 hover:opacity-100"
                        onClick={(event) => {
                          event.stopPropagation();
                          setRemoving({ id: row.id, title: row.title ?? "Conversa" });
                        }}
                      >
                        <Trash2 />
                      </Button>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
                {manager && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem render={<Link href={`/app/stores/${storeId}?aba=assistente`} onClick={onClose} />}>
                      <Settings2 />
                      Configurar o assistente
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Nova conversa"
                    onClick={() => startConversation(newConversation())}
                  />
                }
              >
                <SquarePen />
              </TooltipTrigger>
              <TooltipContent>Nova conversa</TooltipContent>
            </Tooltip>
          </>
        )}
        <SheetClose render={<Button variant="ghost" size="icon-sm" aria-label="Fechar o assistente" />}>
          <X />
        </SheetClose>
      </header>

      {status.isLoading || restoring ? (
        <div className="flex flex-1 flex-col gap-3 p-4">
          <Skeleton className="h-16 w-3/4 self-end" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : status.isError && !status.data ? (
        // Unreachable is not "off": the managers would go change settings that are right.
        <Empty className="flex-1 border-0">
          <EmptyHeader>
            <EmptyMedia className="mb-4">
              <PipoFigure size={PIPO_STAGE} mood="error" paused={!shown} interactive />
            </EmptyMedia>
            <EmptyTitle>Não consegui falar com o {ASSISTANT_NAME}</EmptyTitle>
            <EmptyDescription>Verifique a internet e tente de novo.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" loading={status.isFetching} onClick={() => void status.refetch()}>
              <RotateCw data-icon="inline-start" />
              Tentar de novo
            </Button>
          </EmptyContent>
        </Empty>
      ) : !status.data?.enabled ? (
        <Empty className="flex-1 border-0">
          <EmptyHeader>
            <EmptyMedia className="mb-4">
              <PipoFigure size={PIPO_STAGE} mood="sleeping" paused={!shown} interactive />
            </EmptyMedia>
            <EmptyTitle>O {ASSISTANT_NAME} ainda está dormindo</EmptyTitle>
            <EmptyDescription>
              {manager
                ? "Para ligar o assistente, escolha o provedor (Claude, ChatGPT ou Gemini), o modelo e cole a chave da API da loja."
                : "Peça a um gerente da loja para ligar o assistente nas configurações."}
            </EmptyDescription>
          </EmptyHeader>
          {manager && (
            <EmptyContent>
              <Link href={`/app/stores/${storeId}?aba=assistente`} className={buttonVariants()} onClick={onClose}>
                <Settings2 data-icon="inline-start" />
                Configurar o assistente
              </Link>
            </EmptyContent>
          )}
        </Empty>
      ) : (
        <AssistantChat
          key={`${storeId}:${conversation.id}`}
          storeId={storeId}
          conversationId={conversation.id}
          initialMessages={conversation.messages}
          initialFeedback={conversation.feedback}
          page={page}
          role={role}
          usage={status.data.usage}
          models={models}
          model={model}
          onModelChange={setChosenModel}
          effort={effort}
          onEffortChange={setEffort}
          onAnswered={(outcome, text) => {
            const at = Date.now();
            writeAssistantPrefs(prefsScope, { conversationId: conversation.id, conversationAt: new Date(at).toISOString() });
            setConversation((current) => (current.id === conversation.id ? { ...current, activeAt: at } : current));
            onAnswered(outcome, text);
          }}
          onNewConversation={() => startConversation(newConversation())}
          activeAt={conversation.activeAt}
          onMoodChange={onMoodChange}
          corner={corner}
          shown={shown}
          question={conversation.question}
          onQuestionDone={forgetQuestion}
        />
      )}
      <AlertDialogDestructive
        open={removing !== null}
        onOpenChange={(open) => !open && !deleting && setRemoving(null)}
        title="Apagar esta conversa?"
        description={`"${shownRemoving?.title ?? ""}" sai do seu histórico de vez.`}
        confirmLabel="Apagar"
        loading={deleting}
        onConfirm={() => removing && void remove(removing.id)}
      />
    </div>
  );
}
