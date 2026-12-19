"use client";

import { Suspense, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useStoreRole } from "@/hooks/use-store-role";
import { useAppSelector } from "@/redux/hooks";
import { ASSISTANT_NAME, PIPO_MOOD_LABELS, type PipoMood } from "@/lib/pipo";
import { onPipoAsk } from "@/lib/pipo-ask";
import { BRIEF_QUESTION } from "@/lib/pipo-news";
import { businessToday } from "@/lib/report-period";
import { cn } from "@/lib/utils";
import { usePipoAvailable } from "./ask-pipo";
import { pipoPartyColors } from "./pipo-avatar";
import { PipoBubble, type PipoBubbleContent } from "./pipo-bubble";
import { PipoGlyph } from "./pipo-glyph";
import { RollingLabel } from "./rolling-label";
import { type PipoNews, usePipoNews } from "./use-pipo-news";
import { type Ask, AssistantSheet } from "./assistant-sheet";
import { isKeyPress } from "@/lib/key-event";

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
    const onKey = (event: Event) => {
      if (!isKeyPress(event)) return;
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
