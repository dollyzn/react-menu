"use client";

import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react-sync";
import { toast } from "sonner";
import { Archive, ArchiveRestore, ArrowDown, ArrowLeft, Bot, EllipsisVertical, Mail, UserRound } from "lucide-react";
import type { WhatsAppConversationDetail, WhatsAppConversationMessage } from "@react-menu/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from "@/components/ui/message-scroller";
import { Skeleton } from "@/components/ui/skeleton";
import { useHydrated } from "@/hooks/use-hydrated";
import { useNow } from "@/hooks/use-now";
import { cn } from "@/lib/utils";
import {
  useRetryConversationMessageMutation,
  useSetConversationBotMutation,
} from "@/redux/features/conversations/conversationsApi";
import { getErrorMessage } from "@/utils/get-error-message";
import { ConversationAvatar } from "./conversation-avatar";
import { dayLabel, dayOf } from "./chat-time";
import { ImageViewer, type ViewedImage } from "./image-viewer";
import { messageAnchor, MessageBubble, TypingBubble } from "./message-bubble";
import { useAppSelector } from "@/redux/hooks";
import type { ConversationAction } from "./conversation-list";
import { ReplyComposer } from "./reply-composer";

/**
 * The chat's wallpaper: WhatsApp's beige (its deep green at night) under a
 * tile of food and chat doodles in line art (`/conversas/doodles.svg`, a
 * mask painted in a faint tone), with a soft green light from the top and a
 * warm one from the bottom. It stays still while the messages scroll.
 */
export function ChatWallpaper({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-0 overflow-hidden bg-[#efeae2] dark:bg-[#0b141a]", className)}>
      <div className="absolute inset-0 bg-[radial-gradient(120%_60%_at_15%_0%,rgba(0,168,132,0.10),transparent_60%),radial-gradient(90%_55%_at_100%_100%,rgba(245,158,11,0.08),transparent_65%)] dark:bg-[radial-gradient(120%_60%_at_15%_0%,rgba(0,168,132,0.12),transparent_60%),radial-gradient(90%_55%_at_100%_100%,rgba(0,92,75,0.18),transparent_65%)]" />
      <div className="absolute inset-0 bg-[#7c6a4f]/[0.12] mask-[url(/conversas/doodles.svg)] mask-size-[308px] mask-repeat dark:bg-white/[0.045]" />
    </div>
  );
}

/** The open conversation: who it is, the timeline (newest at the bottom) and the reply box. */
/**
 * The messages as the thread draws them: the menu's pages sent one after
 * the other (by the same author) join into one album, like WhatsApp's; the
 * menu's card after them is its own bubble, as on the customer's phone. The
 * album stands for its last page (status, time). A page that didn't go stays
 * out, on its own, with its retry.
 */
function albums(messages: WhatsAppConversationMessage[]) {
  const out: {
    message: WhatsAppConversationMessage;
    pages: number[] | undefined;
    /** The album's other pages (a quote may name any of them). */
    joined: string[];
    previous: WhatsAppConversationMessage | undefined;
  }[] = [];
  for (const message of messages) {
    const last = out.at(-1);
    const open = last?.pages && last.message.menuPage !== null && last.message.from === message.from;
    if (open && message.menuPage !== null && !message.error) {
      last.pages!.push(message.menuPage);
      last.joined.push(last.message.id);
      last.message = message;
      continue;
    }
    out.push({
      message,
      pages: message.menuPage !== null && !message.error ? [message.menuPage] : undefined,
      joined: [],
      previous: last?.message,
    });
  }
  return out;
}

/** This close to the end (px) counts as at the end: new messages are followed. */
const FOLLOW_EDGE = 24;

const DOWN_KEYS = new Set(["ArrowDown", "PageDown", "End", " "]);
/** A gesture is over after this long without another event (a flick's momentum included). */
const SETTLE_MS = 150;

/**
 * The thread's viewport. The scroller lets go of the end on any wheel, touch
 * or key, and holds it again only on a scroll that ends there: a wheel down
 * already at the end scrolls nothing, so new messages weren't followed until
 * the next scroll. Going down at the end holds it again at once.
 */
function FollowingViewport({ children }: { children: ReactNode }) {
  const { scrollToEnd } = useMessageScroller();
  // One check per gesture, once it settles: where it started, and a timer.
  const gesture = useRef<{ top: number; timer: number } | null>(null);
  useEffect(() => () => window.clearTimeout(gesture.current?.timer), []);

  const start = (viewport: HTMLElement) => {
    if (!gesture.current) gesture.current = { top: viewport.scrollTop, timer: 0 };
  };
  /** Once the gesture stops: held again only if it didn't go up and ended at the end. */
  const settle = (viewport: HTMLElement) => {
    start(viewport);
    const current = gesture.current!;
    window.clearTimeout(current.timer);
    current.timer = window.setTimeout(() => {
      gesture.current = null;
      const atEnd = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= FOLLOW_EDGE;
      if (atEnd && viewport.scrollTop >= current.top - 1) scrollToEnd({ behavior: "auto" });
    }, SETTLE_MS);
  };

  return (
    <MessageScrollerViewport
      aria-label="Mensagens da conversa"
      onWheel={(event) => {
        if (event.deltaY > 0) settle(event.currentTarget);
      }}
      onTouchStart={(event) => start(event.currentTarget)}
      onTouchEnd={(event) => settle(event.currentTarget)}
      onKeyDown={(event) => {
        if (DOWN_KEYS.has(event.key) && !(event.key === " " && event.shiftKey)) settle(event.currentTarget);
      }}
    >
      {children}
    </MessageScrollerViewport>
  );
}

/** A message Meta knows (the customer's, or ours once sent) can be answered. */
const quotable = (message: WhatsAppConversationMessage) =>
  message.id.startsWith("in-") ||
  (message.id.startsWith("out-") && ["sent", "delivered", "read"].includes(message.status ?? ""));

/** A message as its quote shows it (the same words the API gives once sent). */
function quotePreview(message: WhatsAppConversationMessage, customer: string | null) {
  const text =
    message.text ||
    (message.media?.kind === "audio"
      ? "🎤 Áudio"
      : message.media?.kind === "image"
        ? "📷 Foto"
        : message.media?.kind === "document"
          ? `📄 ${message.media.name ?? "Documento"}`
          : message.menuCards || message.menuPage
            ? "📋 Cardápio"
            : "Mensagem");
  return {
    id: message.id,
    from: message.from,
    author: message.from === "customer" ? customer : message.author,
    text: text.slice(0, 160),
  };
}

/** A reply that didn't go is sent again only within this (the API refuses older ones). */
const RETRY_MS = 24 * 60 * 60 * 1000;

export function ConversationThread({
  storeId,
  conversation,
  failed,
  onRetry,
  onBack,
  onAction,
  rail,
  draft,
  onDraft,
  focusSignal,
}: {
  storeId: string;
  /** Undefined while it loads. */
  conversation: WhatsAppConversationDetail | undefined;
  failed: boolean;
  onRetry: () => void;
  onBack: () => void;
  /** The header menu's "Marcar como não lida" and "Arquivar" (the page closes it first). */
  onAction: (action: ConversationAction) => void;
  /** The floating buttons that open the contact and Pipo. */
  rail?: ReactNode;
  draft: string;
  onDraft: (text: string) => void;
  /** Changes when something (Pipo's suggestion) put text in the reply box: focus it. */
  focusSignal: number;
}) {
  const hydrated = useHydrated();
  const now = useNow(60_000);
  const reduceMotion = useReducedMotion();
  const [image, setImage] = useState<ViewedImage | null>(null);
  // The message being answered (one thread per conversation: keyed by id, so it never leaks).
  const [quoting, setQuoting] = useState<NonNullable<WhatsAppConversationMessage["replyTo"]> | null>(null);
  const [retry] = useRetryConversationMessageMutation();
  const [setBot] = useSetConversationBotMutation();
  // Replies written here showed at once (optimistic): the author's own aren't new when the API's copy comes.
  const me = useAppSelector((state) => state.auth.user?.name ?? "Você");
  // Messages already there when the conversation opened don't animate in (one thread per conversation: keyed by id).
  const [known, setKnown] = useState<ReadonlySet<string> | null>(null);
  if (conversation && !known) setKnown(new Set(conversation.messages.map((message) => message.id)));

  if (!conversation) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex h-16 shrink-0 items-center gap-3 border-b px-3">
          <Button variant="ghost" size="icon-sm" className="lg:hidden" onClick={onBack} aria-label="Voltar para as conversas">
            <ArrowLeft />
          </Button>
          <Skeleton className="size-10 rounded-full" />
          <Skeleton className="h-5 w-40" />
        </div>
        <div className="relative flex flex-1 items-center justify-center">
          <ChatWallpaper />
          {failed && (
            <Empty className="relative max-w-sm bg-background/90">
              <EmptyHeader>
                <EmptyTitle>Não consegui abrir a conversa</EmptyTitle>
                <EmptyDescription>Confira a conexão e tente de novo.</EmptyDescription>
              </EmptyHeader>
              <Button variant="outline" size="sm" onClick={onRetry}>
                Tentar de novo
              </Button>
            </Empty>
          )}
        </div>
      </div>
    );
  }

  const human = conversation.state === "human";
  const typing = conversation.typing;
  const windowOpen = hydrated && new Date(conversation.windowEndsAt).getTime() > now;

  return (
    <section aria-label="Conversa" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-16 shrink-0 items-center gap-3 border-b bg-background px-3">
        <Button variant="ghost" size="icon-sm" className="lg:hidden" onClick={onBack} aria-label="Voltar para as conversas">
          <ArrowLeft />
        </Button>
        <ConversationAvatar name={conversation.name} waiting={conversation.waiting} className="size-10" />
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="truncate font-semibold">{conversation.name ?? conversation.fullPhone}</h2>
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            {typing ? <span className="font-medium text-whatsapp">digitando…</span> : conversation.fullPhone}
          </span>
        </div>
        {human ? (
          <Badge className="bg-warning/15 text-warning max-sm:hidden">
            <UserRound /> {conversation.waiting ? "Esperando a equipe" : "Com a equipe"}
          </Badge>
        ) : (
          <Badge variant="secondary" className="max-sm:hidden">
            <Bot /> Automático
          </Badge>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" />} aria-label="Mais ações da conversa">
            <EllipsisVertical />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56">
            <DropdownMenuItem
              onClick={() =>
                void setBot({ storeId, id: conversation.id, action: human ? "resume" : "pause" })
                  .unwrap()
                  .catch((error: unknown) => toast.error(getErrorMessage(error, "Não consegui mudar o atendimento.")))
              }
            >
              {human ? (
                <>
                  <Bot /> Devolver ao automático
                </>
              ) : (
                <>
                  <UserRound /> Assumir a conversa
                </>
              )}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onAction("unread")}>
              <Mail /> Marcar como não lida
            </DropdownMenuItem>
            {conversation.archived ? (
              <DropdownMenuItem onClick={() => onAction("unarchive")}>
                <ArchiveRestore /> Desarquivar
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onClick={() => onAction("archive")}>
                <Archive /> Arquivar
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {/* The field is inside too: sending goes to the end, like WhatsApp. */}
      <MessageScrollerProvider autoScroll scrollEdgeThreshold={FOLLOW_EDGE}>
        <div className="relative min-h-0 flex-1">
          <ChatWallpaper />
          <MessageScroller>
            <FollowingViewport>
              <MessageScrollerContent
                role="log"
                aria-label="Mensagens"
                className="mx-auto w-full max-w-3xl gap-0 px-3 pt-2 pb-4 sm:px-6 sm:pr-16 xl:pr-6"
              >
                {albums(conversation.messages).map(({ message, pages, joined, previous }) => {
                  const newDay = hydrated && (!previous || dayOf(previous.at) !== dayOf(message.at));
                  // A new author (another person, or the store's phone) names itself again.
                  const first =
                    !previous || newDay || previous.from !== message.from || previous.author !== message.author;
                  // New ones spring in, once: a reply from this panel did as its optimistic
                  // bubble, so the API's copy (another id, with the ticks) takes its place quietly.
                  const fresh =
                    Boolean(known) &&
                    !known?.has(message.id) &&
                    (message.from !== "staff" || message.id.startsWith("local-") || message.author !== me);
                  return (
                    <Fragment key={message.id}>
                      {newDay && (
                        <div className="sticky top-1 z-10 my-2 flex justify-center">
                          <span className="rounded-lg bg-white/90 px-3 py-1 text-xs font-medium text-[#54656f] shadow-xs backdrop-blur dark:bg-[#182229]/90 dark:text-[#8696a0]">
                            {dayLabel(message.at, now)}
                          </span>
                        </div>
                      )}
                      <MessageScrollerItem messageId={message.id}>
                        <motion.div
                          initial={fresh && !reduceMotion ? { opacity: 0, y: 12, scale: 0.97 } : false}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          transition={{ type: "spring", stiffness: 420, damping: 32 }}
                          className="flex rounded-lg"
                          id={messageAnchor(message.id)}
                          data-message
                        >
                          {joined.map((id) => (
                            <span key={id} id={messageAnchor(id)} hidden />
                          ))}
                          <MessageBubble
                            message={message}
                            pages={pages}
                            menuImageUrl={conversation.menuImageUrl}
                            hydrated={hydrated}
                            first={first}
                            onOpenImage={setImage}
                            onReply={
                              windowOpen && !message.deleted && quotable(message)
                                ? () => setQuoting(quotePreview(message, conversation.name))
                                : undefined
                            }
                            onRetry={
                              message.error &&
                              !message.fromPhone &&
                              (!hydrated || (windowOpen && now - new Date(message.at).getTime() < RETRY_MS))
                                ? () =>
                                    void retry({ storeId, id: conversation.id, messageId: message.id })
                                        .unwrap()
                                        .catch((error: unknown) =>
                                          toast.error(getErrorMessage(error, "Não consegui enviar de novo."))
                                        )
                                : undefined
                            }
                          />
                        </motion.div>
                      </MessageScrollerItem>
                    </Fragment>
                  );
                })}
                <AnimatePresence>
                  {typing && (
                    <MessageScrollerItem key="typing" messageId="typing">
                      <motion.div
                        initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0 }}
                      >
                        <TypingBubble />
                      </motion.div>
                    </MessageScrollerItem>
                  )}
                </AnimatePresence>
              </MessageScrollerContent>
            </FollowingViewport>
            <MessageScrollerButton
              size="icon"
              className="rounded-full shadow-md"
              aria-label="Ir para a última mensagem"
            >
              <ArrowDown />
            </MessageScrollerButton>
          </MessageScroller>
          {rail && <div className="absolute top-3 right-3 z-20">{rail}</div>}
        </div>

        <ReplyComposer
          storeId={storeId}
          conversationId={conversation.id}
          windowOpen={!hydrated || windowOpen}
          botActive={!human}
          text={draft}
          onTextChange={onDraft}
          focusSignal={focusSignal}
          quoting={quoting}
          onQuoting={setQuoting}
        />
      </MessageScrollerProvider>

      <ImageViewer image={image} onClose={() => setImage(null)} />
    </section>
  );
}
