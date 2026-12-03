"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, usePathname, useSearchParams } from "next/navigation";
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
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { AlertDialogDestructive } from "@/components/app/alert-dialog-destructive";
import { useLastValue } from "@/hooks/use-last-value";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { AssistantEffort } from "@react-menu/contracts";
import { useStoreRole } from "@/hooks/use-store-role";
import { useAppSelector } from "@/redux/hooks";
import { type AssistantUIMessage, pageOf, readAssistantPrefs, writeAssistantPrefs } from "@/lib/assistant";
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
import { PipoGlyph } from "./pipo-glyph";

type Conversation = { id: string; messages: AssistantUIMessage[] };

const newConversation = (): Conversation => ({ id: randomId(), messages: [] });

/**
 * The store assistant in the panel header: a button (and Ctrl/⌘ + J) that
 * opens it in a side sheet, for managers and attendants. The conversation
 * stays while the sheet is closed; the history menu reopens older ones.
 */
export function AssistantPanel() {
  const params = useParams<{ store?: string }>();
  const storeId = params.store ?? null;
  const role = useStoreRole(storeId ?? "");
  const userId = useAppSelector((state) => state.auth.user?.id);
  const allowed = storeId !== null && (role === "manager" || role === "attendant");
  const [open, setOpenState] = useState(false);
  // Mounted on the first open, then kept (closing the sheet keeps the
  // conversation, and an answer still arriving goes on arriving).
  const [opened, setOpened] = useState(false);
  if (open && !opened) setOpened(true);
  // Pipo's face, for the button too: busy while an answer comes in, and an
  // answer that arrived with the sheet closed waits to be seen.
  const [pipo, setPipo] = useState<{ mood: PipoMood; busy: boolean }>({ mood: "idle", busy: false });
  // Stable, so the chat's effect doesn't run on every render of the panel.
  const reportPipo = useCallback(
    (mood: PipoMood, busy: boolean) => setPipo((current) => (current.mood === mood && current.busy === busy ? current : { mood, busy })),
    []
  );
  /** An answer that ended with the sheet closed: answered, or failed. */
  const [unseen, setUnseen] = useState<"answered" | "failed" | null>(null);
  // Another store: nothing of the last one's chat on the button.
  const [moodStore, setMoodStore] = useState(storeId);
  if (storeId !== moodStore) {
    setMoodStore(storeId);
    setPipo({ mood: "idle", busy: false });
    setUnseen(null);
  }
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);
  const setOpen = (value: boolean | ((current: boolean) => boolean)) => {
    setOpenState(value);
    setUnseen(null);
  };
  const busy = pipo.busy;
  const news = unseen === "failed" ? " (não conseguiu responder)" : unseen ? " (resposta nova)" : busy ? " (respondendo)" : "";

  useEffect(() => {
    if (!allowed) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "j") {
        event.preventDefault();
        setOpenState((value) => !value);
        setUnseen(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [allowed]);

  if (!allowed) return null;
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Abrir o ${ASSISTANT_NAME}, o assistente${news}`}
              className="group/pipo relative text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
              onClick={() => setOpen(true)}
            />
          }
        >
          <PipoGlyph busy={busy} unseen={unseen !== null} />
          <span className="max-sm:hidden">{ASSISTANT_NAME}</span>
          {unseen && (
            <span aria-hidden className="absolute top-1 right-1 flex size-2">
              <span className="absolute inset-0 animate-ping rounded-full bg-primary-foreground opacity-75 motion-reduce:animate-none" />
              <span className="relative size-2 rounded-full bg-primary-foreground" />
            </span>
          )}
        </TooltipTrigger>
        <TooltipContent className="flex items-center gap-2">
          {unseen === "failed"
            ? `${ASSISTANT_NAME} não conseguiu responder`
            : unseen
              ? `${ASSISTANT_NAME} respondeu`
              : busy ? `${ASSISTANT_NAME} está respondendo…` : `${ASSISTANT_NAME}, o assistente`}
          <KbdGroup>
            <Kbd>Ctrl</Kbd>
            <Kbd>J</Kbd>
          </KbdGroup>
        </TooltipContent>
      </Tooltip>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          keepMounted
          side="right"
          showCloseButton={false}
          // Straight to the field (the header's first button would open its tooltip).
          // While the field is still disabled (status loading), the sheet itself.
          initialFocus={() => {
            const field = document.getElementById("assistant-prompt") as HTMLTextAreaElement | null;
            return field && !field.disabled ? field : document.querySelector<HTMLElement>("[data-slot=sheet-content]");
          }}
          // Whole width on phones; the sheet's default 3/4 squeezed the input.
          className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
        >
          {/* useSearchParams (the store page's tab) needs a Suspense boundary. */}
          <Suspense>
            {opened && (
              <AssistantSheet
                key={`${userId}:${storeId}`}
                storeId={storeId}
                role={role}
                open={open}
                mood={pipo.mood}
                onMoodChange={reportPipo}
                // Stopped by the person: nothing to tell them.
                onAnswered={(outcome) => outcome !== "stopped" && !openRef.current && setUnseen(outcome)}
                onClose={() => setOpen(false)}
              />
            )}
          </Suspense>
        </SheetContent>
      </Sheet>
    </>
  );
}

function AssistantSheet({
  storeId,
  role,
  open,
  mood: chatMood,
  onMoodChange,
  onAnswered,
  onClose,
}: {
  storeId: string;
  role: "manager" | "attendant" | "kitchen" | null;
  /** The sheet is on screen (closed, it stays mounted: Pipo stops moving). */
  open: boolean;
  /** Pipo's face in the chat (kept by the panel: the header's button shows it too). */
  mood: PipoMood;
  onMoodChange: (mood: PipoMood, answering: boolean) => void;
  /** An answer ended (the button marks it when the sheet is closed). */
  onAnswered: (outcome: AnswerOutcome) => void;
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
  const [prefs] = useState(() => readAssistantPrefs(prefsScope));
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
    writeAssistantPrefs(prefsScope, { conversationId: next.messages.length ? next.id : null });
  };

  useEffect(() => {
    if (!prefs.conversationId) return;
    let cancelled = false;
    loadConversation({ storeId, id: prefs.conversationId })
      .unwrap()
      .then((detail) => {
        if (!cancelled) setConversation({ id: detail.id, messages: detail.messages as AssistantUIMessage[] });
      })
      // Gone (deleted, another device): a new one.
      .catch(() => writeAssistantPrefs(prefsScope, { conversationId: null }))
      .finally(() => !cancelled && setRestoring(false));
    return () => {
      cancelled = true;
    };
  }, [loadConversation, prefs.conversationId, prefsScope, storeId]);
  const models = status.data?.models ?? [];
  const model = models.some((item) => item.id === chosenModel) ? chosenModel : (status.data?.defaultModel ?? null);
  const manager = role === "manager";
  const off = Boolean(status.data && !status.data.enabled);
  const loadingChat = status.isLoading || restoring;
  const mood: PipoMood = status.isError && !status.data ? "error" : off ? "sleeping" : loadingChat ? "searching" : chatMood;
  // The header's spot for Pipo: the chat puts him there (a portal) once the
  // conversation starts; while it loads he waits there himself.
  const [corner, setCorner] = useState<HTMLElement | null>(null);

  const openConversation = async (id: string) => {
    try {
      const detail = await loadConversation({ storeId, id }).unwrap();
      startConversation({ id, messages: detail.messages as AssistantUIMessage[] });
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
          {loadingChat && <PipoFigure size={PIPO_CORNER} mood={mood} paused={!open} />}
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
              <PipoFigure size={PIPO_STAGE} mood="error" paused={!open} interactive />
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
              <PipoFigure size={PIPO_STAGE} mood="sleeping" paused={!open} interactive />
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
          page={page}
          role={role}
          usage={status.data.usage}
          models={models}
          model={model}
          onModelChange={setChosenModel}
          effort={effort}
          onEffortChange={setEffort}
          onAnswered={(outcome) => {
            writeAssistantPrefs(prefsScope, { conversationId: conversation.id });
            onAnswered(outcome);
          }}
          onMoodChange={onMoodChange}
          corner={corner}
          open={open}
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
