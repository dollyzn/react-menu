"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithApprovalResponses } from "ai";
import { ChevronLeft, ChevronRight, RotateCw, Sparkles, TriangleAlert, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Spinner } from "@/components/ui/spinner";
import { useHorizontalScroll } from "@/hooks/use-horizontal-scroll";
import type {
  AssistantEffort,
  AssistantMessageFeedback,
  AssistantModelChoice,
  AssistantUsage,
  StoreRole,
} from "@react-menu/contracts";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { getApiBaseUrl } from "@/lib/api-base-url";
import { type AssistantUIMessage, chatErrorText, isToolPart, suggestionsFor } from "@/lib/assistant";
import { baseApi } from "@/redux/api/baseApi";
import { assistantTagsAfterAnswer, panelTagsAfterWrite, useSuggestAssistantQuestionsMutation } from "@/redux/features/assistant/assistantApi";
import { useAppDispatch } from "@/redux/hooks";
import { AnswerFeedback } from "./answer-feedback";
import { AssistantMessage, changedData, UserMessage } from "./assistant-message";
import { PromptInput, type PromptPhoto, type SessionContext } from "./prompt-input";
import { PIPO_CORNER, PIPO_STAGE, PipoFigure } from "./pipo-avatar";
import { usePipoMood } from "./use-pipo-mood";
import { ASSISTANT_NAME, type PipoMood } from "@/lib/pipo";

/** The stage's entrances: a long, soft ease-out. */
const EASE = [0.16, 1, 0.3, 1] as const;

type FollowUps = { messageId: string; suggestions: string[] };

/** How an answer ended. */
export type AnswerOutcome = "answered" | "failed" | "stopped";

/** The answer's text, for a preview outside the chat (the header's bubble). */
const answerText = (message: AssistantUIMessage) =>
  message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join(" ")
    .trim();

/**
 * The chat's connection to the API. The API keeps the conversation, so only
 * the newest message goes, with how hard to think and the screen the person
 * is on (also on the request the chat sends by itself after approvals).
 */
type Settings = { effort: AssistantEffort; page: string | null; model: string | null };

class AssistantTransport extends DefaultChatTransport<AssistantUIMessage> {
  #settings: Settings = { effort: "fast", page: null, model: null };

  constructor(storeId: string) {
    super({
      api: `${getApiBaseUrl()}stores/${storeId}/assistant/chat`,
      credentials: "include",
      prepareSendMessagesRequest: ({ id, messages }) => ({
        body: {
          id,
          message: messages.at(-1),
          effort: this.#settings.effort,
          page: this.#settings.page ?? undefined,
          model: this.#settings.model ?? undefined,
        },
      }),
    });
  }

  configure(settings: Settings) {
    this.#settings = settings;
  }
}

/**
 * This conversation's tokens (every answer's, summed) and how full the
 * context is (the last answer's last call), against its model's window.
 */
function sessionOf(messages: AssistantUIMessage[], models: AssistantModelChoice[], chosen: string | null): SessionContext {
  const tokens = { input: 0, output: 0, reasoning: 0, cachedInput: 0 };
  let contextTokens = 0;
  let lastModel: string | undefined;
  for (const message of messages) {
    const metadata = message.metadata;
    if (message.role !== "assistant" || !metadata?.tokens) continue;
    tokens.input += metadata.tokens.input;
    tokens.output += metadata.tokens.output;
    tokens.reasoning += metadata.tokens.reasoning;
    tokens.cachedInput += metadata.tokens.cachedInput;
    contextTokens = metadata.contextTokens ?? contextTokens;
    lastModel = metadata.model ?? lastModel;
  }
  const window = models.find((item) => item.id === (lastModel ?? chosen))?.contextWindow ?? null;
  return { tokens, contextTokens, contextWindow: window };
}

/** The strip's edges fade where there is more to scroll. */
function edgeMask(start: boolean, end: boolean) {
  if (!start && !end) return undefined;
  const from = start ? "transparent, black 32px" : "black";
  const to = end ? "black calc(100% - 32px), transparent" : "black";
  return `linear-gradient(to right, ${from}, ${to})`;
}

/**
 * One-tap questions (Suggestion pattern): outline pills that scroll
 * sideways, with a mouse too (wheel, drag, arrows on the edges). While the
 * assistant writes the next questions for its answer, the strip says so and
 * the screen's questions wait dimmed; the written ones come in one by one.
 */
function Suggestions({
  items,
  listKey,
  onPick,
  disabled,
  fromAnswer,
  loading,
}: {
  items: string[];
  /** Changes when the list is another one (the screen's, or an answer's): it starts over at the left. */
  listKey: string;
  onPick: (text: string) => void;
  disabled?: boolean;
  /** Written by the assistant for its last answer (marked with a sparkle). */
  fromAnswer?: boolean;
  /** The assistant is writing the next questions. */
  loading?: boolean;
}) {
  const strip = useHorizontalScroll<HTMLDivElement>();
  const reduce = useReducedMotion();
  const { ref, measure } = strip;
  useEffect(() => {
    ref.current?.scrollTo({ left: 0 });
    measure();
  }, [listKey, ref, measure]);
  const mask = edgeMask(strip.start, strip.end);

  return (
    <div className="relative -mx-4" aria-busy={loading || undefined}>
      <div
        ref={ref}
        className="flex gap-2 overflow-x-auto px-4 pb-1 select-none [scrollbar-width:none] data-dragging:cursor-grabbing data-dragging:*:pointer-events-none"
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
        role="list"
        aria-label={fromAnswer ? "Sugestões para continuar" : "Sugestões"}
      >
        {/* Outside the presence: it goes the moment the questions arrive. */}
        {loading && (
          <span
            role="listitem"
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-dashed border-primary/40 px-3 text-xs text-muted-foreground animate-in fade-in-0 zoom-in-95 duration-200 motion-reduce:animate-none"
          >
            <Spinner className="text-primary" /> Pensando em sugestões…
          </span>
        )}
        <AnimatePresence initial={false} mode="popLayout">
          {items.map((text, index) => (
            <motion.div
              key={`${listKey}:${text}`}
              role="listitem"
              layout={!reduce}
              initial={reduce ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: loading ? 0.5 : 1, y: 0 }}
              exit={reduce ? undefined : { opacity: 0, y: -6 }}
              transition={{ duration: 0.22, delay: reduce ? 0 : index * 0.05 }}
              className="shrink-0"
            >
              <Button
                variant="outline"
                size="sm"
                className="rounded-full font-normal"
                disabled={disabled}
                onClick={() => onPick(text)}
              >
                {fromAnswer && <Sparkles data-icon="inline-start" className="text-primary" />}
                {text}
              </Button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      {/* Mice and trackpads (touch swipes): more on each side. */}
      {strip.start && (
        <Button
          variant="outline"
          size="icon-xs"
          aria-label="Ver as sugestões anteriores"
          className="absolute inset-y-0 left-2 my-auto hidden rounded-full bg-background shadow-sm [@media(pointer:fine)]:inline-flex"
          onClick={() => strip.scrollBy(-1)}
        >
          <ChevronLeft />
        </Button>
      )}
      {strip.end && (
        <Button
          variant="outline"
          size="icon-xs"
          aria-label="Ver mais sugestões"
          className="absolute inset-y-0 right-2 my-auto hidden rounded-full bg-background shadow-sm [@media(pointer:fine)]:inline-flex"
          onClick={() => strip.scrollBy(1)}
        >
          <ChevronRight />
        </Button>
      )}
    </div>
  );
}

/**
 * A conversation with the store assistant: the thread (Chat pattern, on
 * Message Scroller), the field, and the answers streamed from the API
 * (AI SDK UI messages). Writes wait for an Aprovar/Recusar on their card;
 * the chat goes on by itself once every one is answered.
 */
export function AssistantChat({
  storeId,
  conversationId,
  initialMessages,
  initialFeedback,
  page,
  role,
  usage,
  models,
  model,
  onModelChange,
  effort,
  onEffortChange,
  onAnswered,
  onMoodChange,
  corner,
  shown,
  question,
  onQuestionDone,
}: {
  storeId: string;
  conversationId: string;
  initialMessages: AssistantUIMessage[];
  /** The person's 👍/👎 on the answers, by message id (a conversation opened again). */
  initialFeedback?: Record<string, AssistantMessageFeedback>;
  page: string | null;
  role: StoreRole | null;
  usage?: AssistantUsage;
  /** The store's models and the one chosen (kept by the panel across conversations). */
  models: AssistantModelChoice[];
  model: string | null;
  onModelChange: (id: string) => void;
  effort: AssistantEffort;
  onEffortChange: (effort: AssistantEffort) => void;
  /** After each answer: the conversation exists and is the one to come back to. */
  onAnswered?: (outcome: AnswerOutcome, text: string) => void;
  /** Pipo's face in the panel's header follows the chat. */
  onMoodChange?: (mood: PipoMood, answering: boolean) => void;
  /** The header's spot, where Pipo flies to once the conversation starts. */
  corner: HTMLElement | null;
  /** The sheet is on screen, or still sliding closed (gone, Pipo holds still). */
  shown: boolean;
  /** Asked as soon as the chat is up ("Perguntar ao Pipo" on a chart, the morning brief). */
  question?: string;
  /** The question was sent (or dropped over the day's limit): the conversation can forget it. */
  onQuestionDone?: () => void;
}) {
  const dispatch = useAppDispatch();
  // One transport per conversation (the chat is keyed by it); what it sends
  // with each request is kept up to date outside render.
  const [transport] = useState(() => new AssistantTransport(storeId));
  useEffect(() => transport.configure({ effort, page, model }), [transport, effort, page, model]);

  const [suggest] = useSuggestAssistantQuestionsMutation();
  const [followUps, setFollowUps] = useState<FollowUps | null>(null);
  /** The answer whose next questions are being written (the strip shows it). */
  const [suggesting, setSuggesting] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  /** Answers that ended well (each one a moment of happy face). */
  const [answered, setAnswered] = useState(0);
  const [ratings, setRatings] = useState<Record<string, AssistantMessageFeedback>>(() => initialFeedback ?? {});
  /** Answers the person stopped (a face held for a tool ends with them). */
  const [stopped, setStopped] = useState(0);
  const { messages, sendMessage, status, stop, error, regenerate, addToolApprovalResponse, clearError } =
    useChat<AssistantUIMessage>({
      id: conversationId,
      messages: initialMessages,
      transport,
      // At most ~20 renders a second while it streams (not one per token).
      throttle: 50,
      sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
      onFinish: ({ message, isAbort, isError }) => {
        // Next questions written for this answer; not while a change waits (the card is the next step).
        const waiting = message.parts.some((part) => isToolPart(part) && part.state === "approval-requested");
        if (isAbort) setStopped((count) => count + 1);
        if (!isAbort && !isError && !waiting) {
          setAnswered((count) => count + 1);
          setSuggesting(message.id);
          void suggest({ storeId, id: conversationId, model })
            .unwrap()
            .then((result) => result.messageId && setFollowUps(result as FollowUps))
            .catch(() => undefined)
            .finally(() => setSuggesting((current) => (current === message.id ? null : current)));
        }
        // A change the assistant made: the panel's screens behind the sheet refetch.
        const wrote = changedData(message);
        dispatch(baseApi.util.invalidateTags([...assistantTagsAfterAnswer(storeId), ...(wrote ? panelTagsAfterWrite(storeId) : [])]));
        onAnswered?.(isAbort ? "stopped" : isError ? "failed" : "answered", answerText(message));
      },
    });

  const busy = status === "submitted" || status === "streaming";
  const lastMetadataUsage = [...messages].reverse().find((message) => message.metadata?.usage)?.metadata?.usage;
  const currentUsage = lastMetadataUsage ?? usage;
  const limitReached = Boolean(currentUsage && currentUsage.used >= currentUsage.limit);
  const [seed] = useState(() => Math.random());
  const last = messages.at(-1);
  // Asked after this answer, or kept with it (a conversation opened again).
  const written =
    followUps && followUps.messageId === last?.id ? followUps.suggestions : (last?.metadata?.suggestions ?? []);
  const followUp = written.length > 0 && !busy;
  const suggestions = followUp ? written : suggestionsFor(page, role, seed);
  // Writing the next questions for the last answer (none yet).
  const loadingFollowUps = !busy && !followUp && suggesting !== null && suggesting === last?.id;
  const errorText = chatErrorText(error);
  const session = sessionOf(messages, models, model);
  const lastMessage = messages.at(-1);
  const lastChanged = lastMessage?.role === "assistant" && changedData(lastMessage);
  const { mood, wake } = usePipoMood({
    status,
    message: lastMessage,
    error: Boolean(errorText),
    drafting,
    exhausted: limitReached,
    suggesting: loadingFollowUps,
    answered,
    stopped,
  });
  // The panel's button shows him too; "answering" is the request itself (writing
  // the next questions looks like thinking, but nothing is being answered).
  useEffect(() => onMoodChange?.(mood, busy), [mood, busy, onMoodChange]);
  // Gone (another store, the assistant turned off): the button must not keep his last face.
  useEffect(() => () => onMoodChange?.("idle", false), [onMoodChange]);
  const reduce = useReducedMotion();
  const enter = (delay: number) =>
    reduce
      ? {}
      : {
          initial: { opacity: 0, y: 8, filter: "blur(6px)" },
          animate: { opacity: 1, y: 0, filter: "blur(0px)" },
          transition: { duration: 0.5, delay, ease: EASE },
        };

  const send = (text: string, photos: PromptPhoto[] = []) => {
    clearError();
    void sendMessage({
      text,
      files: photos.map(({ mediaType, url, filename }) => ({ type: "file" as const, mediaType, url, filename })),
    });
  };

  // Once, and not past the day's limit. A tick later: useChat stops its chat
  // when unmounted, and development's double effects unmount once right away
  // (a message sent at mount would be aborted there).
  // The conversation then forgets it (`onQuestionDone`): asked once, never later
  // by itself (a remount, the limit freeing up the next day).
  const asked = useRef(false);
  useEffect(() => {
    if (!question || asked.current) return;
    if (limitReached) {
      asked.current = true;
      onQuestionDone?.();
      return;
    }
    const timer = setTimeout(() => {
      asked.current = true;
      void sendMessage({ text: question });
      onQuestionDone?.();
    });
    return () => clearTimeout(timer);
  }, [question, limitReached, sendMessage, onQuestionDone]);

  // On the stage only when nothing was said and nothing is about to be: a
  // question from elsewhere starts in the thread, Pipo already in the corner
  // (no flight while the sheet slides in).
  const staged = messages.length === 0 && (!question || limitReached);

  return (
    // Someone's there: Pipo wakes up (he dozes after a while alone).
    <div className="flex min-h-0 flex-1 flex-col" onPointerMove={wake} onPointerDown={wake} onKeyDown={wake}>
      {!staged && corner && createPortal(<PipoFigure size={PIPO_CORNER} mood={mood} paused={!shown} interactive />, corner)}
      <div className="min-h-0 flex-1">
        {staged ? (
          <Empty className="h-full justify-center gap-4 border-0 px-4">
            <EmptyHeader>
              <EmptyMedia className="relative isolate mb-4">
                {/* A soft glow comes up behind him on the stage. */}
                <motion.span
                  aria-hidden
                  className="absolute inset-[-25%] -z-10 rounded-full bg-[radial-gradient(circle,color-mix(in_oklab,var(--primary)_28%,transparent),transparent_68%)] blur-xl"
                  initial={reduce ? false : { opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.8, ease: EASE }}
                />
                <PipoFigure size={PIPO_STAGE} mood={mood} paused={!shown} interactive />
              </EmptyMedia>
              <motion.div {...enter(0.15)}>
                <EmptyTitle>Oi, eu sou o {ASSISTANT_NAME}! Como posso ajudar?</EmptyTitle>
              </motion.div>
              <motion.div {...enter(0.25)}>
              <EmptyDescription>
                {role === "manager"
                  ? "Eu consulto o sistema por você: vendas, estoque, pedidos, fiado, cardápio e grupos de escolha. Antes de mudar qualquer coisa, mostro o que vai mudar e espero você aprovar."
                  : "Eu consulto por você os pedidos de agora, o cardápio e se a loja está aberta."}
              </EmptyDescription>
              </motion.div>
            </EmptyHeader>
            <EmptyContent className="w-full max-w-sm">
              <div className="flex w-full flex-col gap-2">
                {suggestions.slice(0, 4).map((text, index) => (
                  <motion.div
                    key={text}
                    initial={reduce ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.4, delay: 0.35 + index * 0.06, ease: EASE }}
                  >
                    <Button variant="outline" className="h-auto w-full justify-start py-2 text-left font-normal whitespace-normal" disabled={limitReached} onClick={() => send(text)}>
                      {text}
                    </Button>
                  </motion.div>
                ))}
              </div>
            </EmptyContent>
          </Empty>
        ) : (
          // The thread fades in while Pipo flies to the corner.
          <motion.div className="h-full" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.35, ease: EASE }}>
          <MessageScrollerProvider autoScroll>
            <MessageScroller>
              <MessageScrollerViewport>
                <MessageScrollerContent aria-busy={busy} className="gap-6 px-4 py-4">
                  {messages.map((message, index) => {
                    const last = index === messages.length - 1;
                    return (
                      <MessageScrollerItem
                        key={message.id}
                        messageId={message.id}
                        scrollAnchor={message.role === "user"}
                        // Cards are much taller than the 10rem estimate: rendering
                        // off-screen turns would make the scroll jump.
                        className="[content-visibility:visible]"
                      >
                        {message.role === "user" ? (
                          <UserMessage message={message} waiting={last && status === "submitted"} />
                        ) : (
                          <AssistantMessage
                            message={message}
                            last={last}
                            streaming={busy && last}
                            busy={busy}
                            // Not after a change went through: asking again would lose it.
                            onRetry={last && !changedData(message) ? () => void regenerate({ messageId: message.id }) : undefined}
                            onAnswer={(id, approved) => void addToolApprovalResponse({ id, approved })}
                            question={index > 0 && messages[index - 1].role === "user" ? answerText(messages[index - 1]) : undefined}
                            rating={
                              <AnswerFeedback
                                storeId={storeId}
                                conversationId={conversationId}
                                messageId={message.id}
                                value={ratings[message.id] ?? null}
                                onChange={(value) =>
                                  setRatings((current) => {
                                    const next = { ...current };
                                    if (value) next[message.id] = value;
                                    else delete next[message.id];
                                    return next;
                                  })
                                }
                                // A 👍: Pipo smiles, as after a good answer.
                                onThanks={() => setAnswered((count) => count + 1)}
                              />
                            }
                          />
                        )}
                      </MessageScrollerItem>
                    );
                  })}
                </MessageScrollerContent>
              </MessageScrollerViewport>
              <MessageScrollerButton aria-label="Ir para o fim da conversa" />
            </MessageScroller>
          </MessageScrollerProvider>
          </motion.div>
        )}
      </div>

      <div className="flex flex-col gap-2 border-t bg-background/95 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]">
        {errorText && (
          // The action goes under the text (beside it, a long message ran under the button).
          <Alert variant="destructive" className="border-destructive/30 bg-destructive/5 py-2.5 pr-9">
            <TriangleAlert />
            <AlertTitle>Não deu certo</AlertTitle>
            <AlertDescription>{errorText}</AlertDescription>
            {messages.length > 0 && !limitReached && !lastChanged && (
              <div className="col-start-2 mt-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="border-destructive/30 bg-background text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => void regenerate()}
                >
                  <RotateCw data-icon="inline-start" />
                  Tentar de novo
                </Button>
              </div>
            )}
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Fechar o aviso"
              className="absolute top-2 right-2 text-destructive/70 hover:bg-destructive/10 hover:text-destructive"
              onClick={clearError}
            >
              <X />
            </Button>
          </Alert>
        )}
        {limitReached && !errorText && (
          <p className="text-xs text-muted-foreground">A loja usou todas as mensagens de hoje. Amanhã libera de novo.</p>
        )}
        {messages.length > 0 && (
          <Suggestions
            items={suggestions}
            listKey={followUp ? `answer-${last?.id}` : "screen"}
            fromAnswer={Boolean(followUp)}
            loading={loadingFollowUps}
            onPick={(text) => send(text)}
            disabled={limitReached || busy}
          />
        )}
        <PromptInput
          busy={busy}
          disabled={limitReached}
          usage={currentUsage}
          session={session}
          models={models}
          model={model}
          onModelChange={onModelChange}
          effort={effort}
          onEffortChange={onEffortChange}
          onSubmit={send}
          onStop={() => void stop()}
          onDraftChange={setDrafting}
        />
      </div>
    </div>
  );
}
