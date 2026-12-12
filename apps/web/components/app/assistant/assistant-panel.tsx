"use client";

import { Suspense, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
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
import type { AssistantEffort, AssistantMessageFeedback } from "@react-menu/contracts";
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
import { onPipoAsk } from "@/lib/pipo-ask";
import { BRIEF_QUESTION } from "@/lib/pipo-news";
import { businessToday } from "@/lib/report-period";
import { cn } from "@/lib/utils";
import { usePipoAvailable } from "./ask-pipo";
import { type AnswerOutcome, AssistantChat } from "./assistant-chat";
import { PIPO_CORNER, PIPO_STAGE, PipoFigure, pipoPartyColors } from "./pipo-avatar";
import { PipoBubble, type PipoBubbleContent } from "./pipo-bubble";
import { PipoGlyph } from "./pipo-glyph";
import { RollingLabel } from "./rolling-label";
import { type PipoNews, usePipoNews } from "./use-pipo-news";

type Conversation = {
  id: string;
  messages: AssistantUIMessage[];
  /** The person's 👍/👎, by message id. */
  feedback?: Record<string, AssistantMessageFeedback>;
  question?: string;
};

const newConversation = (question?: string): Conversation => ({ id: randomId(), messages: [], question });

/** A question for the sheet ("Perguntar ao Pipo"): a new id is a new question. */
type Ask = { id: number; text: string };

/** What the button says while an answer comes in with the sheet closed (other faces: "Pensando…"). */
const BUSY_LABELS: Partial<Record<PipoMood, string>> = {
  searching: "Consultando…",
  speaking: "Escrevendo…",
  working: "Alterando…",
};
/** Faces that read as something he is doing (a passing face, like a failed tool's, doesn't). */
const DOING: PipoMood[] = ["thinking", "searching", "speaking", "working"];

/** An answer's start, as plain text (the bubble shows a few lines). */
const preview = (text: string) =>
  text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Confetti popping around Pipo's face, in his colors (none with reduced motion). */
async function throwParty(face: HTMLElement | null) {
  if (!face || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const { default: confetti } = await import("canvas-confetti");
  const rect = face.getBoundingClientRect();
  const origin = { x: (rect.left + rect.width / 2) / window.innerWidth, y: (rect.top + rect.height / 2) / window.innerHeight };
  const colors = pipoPartyColors();
  const burst = { origin, colors, zIndex: 60, disableForReducedMotion: true, scalar: 0.85, ticks: 200, gravity: 0.8 };
  void confetti({ ...burst, particleCount: 70, spread: 360, startVelocity: 22 });
  setTimeout(() => void confetti({ ...burst, particleCount: 40, angle: 300, spread: 100, startVelocity: 30 }), 160);
}

/**
 * The store assistant in the panel header: a button (and Ctrl/⌘ + J) that
 * opens it in a side sheet, for managers and attendants. The conversation
 * stays while the sheet is closed; the history menu reopens older ones.
 * The button also speaks for him when the sheet is closed: what he is
 * doing, an answer that arrived (a bubble with its start), and for
 * managers the day's milestones (confetti) and the morning brief.
 * "Perguntar ao Pipo" anywhere in the panel (`askPipo`) comes here.
 */
export function AssistantPanel() {
  const params = useParams<{ store?: string }>();
  const storeId = params.store ?? null;
  const role = useStoreRole(storeId ?? "");
  const userId = useAppSelector((state) => state.auth.user?.id);
  const firstName = useAppSelector((state) => state.auth.user?.name?.split(" ")[0]);
  const allowed = storeId !== null && (role === "manager" || role === "attendant");
  const [open, setOpenState] = useState(false);
  // Mounted on the first open, then kept (closing the sheet keeps the
  // conversation, and an answer still arriving goes on arriving).
  const [opened, setOpened] = useState(false);
  if (open && !opened) setOpened(true);
  // Closed but still sliding out (until the sheet's animation ends).
  const [closing, setClosing] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    setClosing(!open);
  }
  // Pipo's face, for the button too: busy while an answer comes in, and an
  // answer that arrived with the sheet closed waits to be seen.
  const [pipo, setPipo] = useState<{ mood: PipoMood; busy: boolean }>({ mood: "idle", busy: false });
  // Stable, so the chat's effect doesn't run on every render of the panel.
  const reportPipo = useCallback(
    (mood: PipoMood, busy: boolean) => setPipo((current) => (current.mood === mood && current.busy === busy ? current : { mood, busy })),
    []
  );
  /** An answer that ended with the sheet closed: answered, or failed (with its text). */
  const [unseen, setUnseen] = useState<{ outcome: "answered" | "failed"; text: string; id: number } | null>(null);
  /** Its bubble is up (it goes after a while; the dot stays until the sheet opens). */
  const [peek, setPeek] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const news = usePipoNews({ storeId, userId, manager: allowed && role === "manager" });
  // For the brief's "Conversar sobre isso": asked up front for managers, so the
  // button is the right one the moment the brief shows (the sheet asks it too).
  const available = usePipoAvailable(allowed && role === "manager");
  /** A milestone being celebrated (told once: kept here while its bubble is up). */
  const [party, setParty] = useState<Extract<PipoNews, { kind: "celebrate" }> | null>(null);
  /** Each new thing for the person makes him hop on the button. */
  const [hops, setHops] = useState(0);
  // Another store: nothing of the last one's chat on the button.
  const [moodStore, setMoodStore] = useState(storeId);
  if (storeId !== moodStore) {
    setMoodStore(storeId);
    setPipo({ mood: "idle", busy: false });
    setUnseen(null);
    setPeek(false);
    setParty(null);
    // A question asked in the last store is not asked in this one.
    setAsk(null);
  }
  const openRef = useRef(open);
  const busyRef = useRef(pipo.busy);
  useEffect(() => {
    openRef.current = open;
    busyRef.current = pipo.busy;
  }, [open, pipo.busy]);
  const setOpen = useCallback((value: boolean | ((current: boolean) => boolean)) => {
    setOpenState(value);
    setUnseen(null);
    setPeek(false);
    // A party seen with the sheet open is over (and never thrown twice).
    setParty(null);
  }, []);
  const busy = pipo.busy;
  const buttonNews = unseen?.outcome === "failed" ? " (não conseguiu responder)" : unseen ? " (resposta nova)" : busy ? " (respondendo)" : "";

  useEffect(() => {
    if (!allowed) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "j") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [allowed, setOpen]);

  // "Perguntar ao Pipo": the sheet opens and asks it in a new conversation;
  // an answer still coming in isn't cut short for it.
  // Says whether it was asked.
  const askNow = useCallback(
    (text: string) => {
      setOpen(true);
      if (busyRef.current) {
        toast.info(`O ${ASSISTANT_NAME} está terminando uma resposta. Pergunte de novo quando ele acabar.`);
        return false;
      }
      setAsk((current) => ({ id: (current?.id ?? 0) + 1, text }));
      return true;
    },
    [setOpen]
  );
  useEffect(() => (allowed ? onPipoAsk((text) => void askNow(text)) : undefined), [allowed, askNow]);

  // A milestone reached: told now, once (the news remembers it), with a party.
  if (!open && !peek && !party && news.news?.kind === "celebrate") {
    setParty(news.news);
    setHops(hops + 1);
  }
  const faceRef = useRef<HTMLSpanElement>(null);
  const { done } = news;
  const celebrate = useEffectEvent((told: string[]) => {
    done(told);
  });
  useEffect(() => {
    if (!party) return;
    celebrate(party.all);
    // From his face once the bubble has landed (it springs in from the button).
    const timer = setTimeout(() => void throwParty(faceRef.current), 260);
    return () => clearTimeout(timer);
  }, [party]);

  // What he says from the button, one thing at a time: the answer, a party, the brief.
  let bubble: PipoBubbleContent | null = null;
  let closeBubble: (timedOut: boolean) => void = () => undefined;
  if (!open && unseen && peek) {
    const text = preview(unseen.text);
    bubble =
      unseen.outcome === "failed"
        ? {
            key: `answer-failed:${unseen.id}`,
            mood: "error",
            title: "Não consegui responder",
            body: "Algo deu errado no meio do caminho. Abra para tentar de novo.",
            actions: <Button size="sm" onClick={() => setOpen(true)}>Ver o que houve</Button>,
            autoHideMs: 10_000,
          }
        : {
            key: `answer:${unseen.id}`,
            mood: "happy",
            title: `${ASSISTANT_NAME} respondeu`,
            body: text ? <span className="line-clamp-3">{text}</span> : "Sua resposta está pronta.",
            actions: <Button size="sm" onClick={() => setOpen(true)}>Ver resposta</Button>,
            autoHideMs: 10_000,
          };
    closeBubble = () => setPeek(false);
  } else if (!open && party) {
    bubble = { key: `party:${party.key}`, mood: "happy", title: party.milestone.title, body: party.milestone.text, autoHideMs: 9_000 };
    closeBubble = () => setParty(null);
  } else if (!open && news.news?.kind === "brief") {
    const brief = news.news;
    bubble = {
      key: "brief",
      mood: "speaking",
      title: `${brief.greeting}${firstName ? `, ${firstName}` : ""}! O resumo de hoje:`,
      body: (
        <ul className="grid gap-1">
          {brief.lines.map((line) => (
            <li key={line} className="flex gap-2">
              <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-primary" />
              {line}
            </li>
          ))}
        </ul>
      ),
      footer: (
        <>
          <Button
            size="xs"
            variant="link"
            className="px-0 text-muted-foreground"
            onClick={() => {
              news.silence();
              toast.success(`Combinado: o ${ASSISTANT_NAME} não manda mais resumos e comemorações neste navegador.`);
            }}
          >
            Não mostrar mais
          </Button>
          {available ? (
            <Button
              size="sm"
              // Kept for later when it can't be asked now (an answer still coming in).
              onClick={() => askNow(BRIEF_QUESTION) && done(["brief"])}
            >
              Conversar sobre isso
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => done(["brief"])}>
              Entendi
            </Button>
          )}
        </>
      ),
    };
    closeBubble = () => done(["brief"]);
  }
  // The brief's arrival makes him hop too (the answer's does, in onAnswered).
  // Once per brief: each store's, each day's.
  const [hopFor, setHopFor] = useState<string | null>(null);
  const briefId = bubble?.key === "brief" ? `${storeId}:${businessToday()}` : null;
  if (briefId && hopFor !== briefId) {
    setHopFor(briefId);
    setHops(hops + 1);
  }
  // Stable for the bubble's timer; the latest close is read when it runs.
  const closeRef = useRef(closeBubble);
  useEffect(() => {
    closeRef.current = closeBubble;
  });
  const onCloseBubble = useCallback((timedOut: boolean) => closeRef.current(timedOut), []);

  const label = unseen?.outcome === "failed" ? "Não deu certo" : unseen ? "Respondeu!" : busy && !open ? (BUSY_LABELS[pipo.mood] ?? "Pensando…") : ASSISTANT_NAME;

  if (!allowed) {
    // The sheet goes with the panel: a close still sliding out never ends.
    if (closing) setClosing(false);
    return null;
  }
  return (
    <>
      <div className="relative">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Abrir o ${ASSISTANT_NAME}, o assistente${buttonNews}`}
                className={cn(
                  "group/pipo relative text-primary-foreground transition-[background-color,color,box-shadow] duration-300 hover:bg-primary-foreground/10 hover:text-primary-foreground",
                  // Something to see: the button turns to the bar's light color.
                  unseen && "rounded-full bg-primary-foreground text-primary shadow-sm hover:bg-primary-foreground/90 hover:text-primary",
                  busy && !open && !unseen && "bg-primary-foreground/10"
                )}
                onClick={() => setOpen(true)}
              />
            }
          >
            <span key={hops} className={cn("inline-flex", hops > 0 && "animate-pipo-hop motion-reduce:animate-none")}>
              <PipoGlyph busy={busy} unseen={unseen !== null} />
            </span>
            <RollingLabel text={label} className="max-sm:hidden" />
            {unseen && (
              <span aria-hidden className="absolute -top-0.5 -right-0.5 flex size-2.5">
                <span className="absolute inset-0 animate-ping rounded-full bg-primary-foreground opacity-75 motion-reduce:animate-none" />
                <span className={cn("relative size-2.5 rounded-full ring-2 ring-primary", unseen.outcome === "failed" ? "bg-destructive" : "bg-primary-foreground")} />
              </span>
            )}
          </TooltipTrigger>
          <TooltipContent className="flex items-center gap-2">
            {unseen?.outcome === "failed"
              ? `${ASSISTANT_NAME} não conseguiu responder`
              : unseen
                ? `${ASSISTANT_NAME} respondeu`
                : busy
                  ? `${ASSISTANT_NAME} está ${DOING.includes(pipo.mood) ? PIPO_MOOD_LABELS[pipo.mood] : "respondendo"}…`
                  : `${ASSISTANT_NAME}, o assistente`}
            <KbdGroup>
              <Kbd>Ctrl</Kbd>
              <Kbd>J</Kbd>
            </KbdGroup>
          </TooltipContent>
        </Tooltip>
        <PipoBubble bubble={bubble} onClose={onCloseBubble} faceRef={faceRef} />
      </div>
      {/* What the bubble says, for screen readers (it comes without focus). */}
      <span role="status" className="sr-only">
        {bubble ? `${ASSISTANT_NAME}: ${bubble.title}` : ""}
      </span>
      <Sheet
        open={open}
        onOpenChange={setOpen}
        // Pipo keeps his pose until the sheet is gone (see `shown`).
        onOpenChangeComplete={(isOpen) => {
          if (!isOpen) setClosing(false);
        }}
      >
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
                shown={open || closing}
                ask={ask}
                mood={pipo.mood}
                onMoodChange={reportPipo}
                onAnswered={(outcome, text) => {
                  // Stopped by the person, or seen as it came: nothing to tell them.
                  if (outcome === "stopped" || openRef.current) return;
                  // A new id per answer: its bubble comes in again, with its own time.
                  setUnseen((current) => ({ outcome, text, id: (current?.id ?? 0) + 1 }));
                  setPeek(true);
                  setHops((value) => value + 1);
                }}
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
        if (!cancelled)
          setConversation({ id: detail.id, messages: detail.messages as AssistantUIMessage[], feedback: detail.feedback });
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

  const openConversation = async (id: string) => {
    try {
      const detail = await loadConversation({ storeId, id }).unwrap();
      startConversation({ id, messages: detail.messages as AssistantUIMessage[], feedback: detail.feedback });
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
            writeAssistantPrefs(prefsScope, { conversationId: conversation.id });
            onAnswered(outcome, text);
          }}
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
