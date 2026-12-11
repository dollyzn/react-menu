"use client";

import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowDown, ArrowLeft, Bot, Info, UserRound } from "lucide-react";
import type { WhatsAppConversationDetail } from "@react-menu/contracts";
import { Badge } from "@/components/ui/badge";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useHydrated } from "@/hooks/use-hydrated";
import { useNow } from "@/hooks/use-now";
import { cn } from "@/lib/utils";
import { ConversationAvatar } from "./conversation-avatar";
import { ConversationDetails } from "./conversation-details";
import { dayLabel, dayOf } from "./chat-time";
import { MessageBubble, TypingBubble } from "./message-bubble";
import { ReplyComposer } from "./reply-composer";

/** WhatsApp's wallpaper: its beige (dark green at night) with a faint dot pattern. */
const WALLPAPER =
  "bg-[#efeae2] bg-[radial-gradient(rgba(0,0,0,0.045)_1px,transparent_1px)] [background-size:18px_18px] dark:bg-[#0b141a] dark:bg-[radial-gradient(rgba(255,255,255,0.035)_1px,transparent_1px)]";

/** The open conversation: who it is, the timeline (newest at the bottom) and the reply box. */
export function ConversationThread({
  storeId,
  conversation,
  failed,
  onRetry,
  onBack,
}: {
  storeId: string;
  /** Undefined while it loads. */
  conversation: WhatsAppConversationDetail | undefined;
  failed: boolean;
  onRetry: () => void;
  onBack: () => void;
}) {
  const hydrated = useHydrated();
  const now = useNow(60_000);
  const reduceMotion = useReducedMotion();
  const [details, setDetails] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  // Messages already there when the conversation opened don't animate in (one thread per conversation: keyed by id).
  const [known, setKnown] = useState<ReadonlySet<string> | null>(null);
  if (conversation && !known) setKnown(new Set(conversation.messages.map((message) => message.id)));

  const count = conversation?.messages.length ?? 0;
  const typing = conversation?.typing ?? false;
  // Follow new messages while the person is at the bottom; otherwise offer to jump.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && pinned) element.scrollTop = element.scrollHeight;
  }, [count, typing, conversation?.id, pinned]);

  if (!conversation) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b px-3 py-2.5">
          <Button variant="ghost" size="icon-sm" className="lg:hidden" onClick={onBack} aria-label="Voltar para as conversas">
            <ArrowLeft />
          </Button>
          <Skeleton className="size-10 rounded-full" />
          <Skeleton className="h-5 w-40" />
        </div>
        <div className={cn("flex flex-1 items-center justify-center", WALLPAPER)}>
          {failed && (
            <Empty className="max-w-sm bg-background/90">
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
  const windowOpen = hydrated && new Date(conversation.windowEndsAt).getTime() > now;

  return (
    <section aria-label="Conversa" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex items-center gap-3 border-b bg-background px-3 py-2.5">
        <Button variant="ghost" size="icon-sm" className="lg:hidden" onClick={onBack} aria-label="Voltar para as conversas">
          <ArrowLeft />
        </Button>
        <ConversationAvatar name={conversation.name} waiting={human} className="size-10" />
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="truncate font-semibold">{conversation.name ?? conversation.fullPhone}</h2>
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            {typing ? (
              <span className="font-medium text-whatsapp">digitando…</span>
            ) : (
              conversation.fullPhone
            )}
          </span>
        </div>
        {human ? (
          <Badge className="bg-warning/15 text-warning max-sm:hidden">
            <UserRound /> Com a equipe
          </Badge>
        ) : (
          <Badge variant="secondary" className="max-sm:hidden">
            <Bot /> Automático
          </Badge>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          className="xl:hidden"
          onClick={() => setDetails(true)}
          aria-label="Dados do cliente"
        >
          <Info />
        </Button>
      </header>

      <div className="relative min-h-0 flex-1">
        <div
          ref={scroller}
          onScroll={(event) => {
            const element = event.currentTarget;
            setPinned(element.scrollHeight - element.scrollTop - element.clientHeight < 80);
          }}
          className={cn("absolute inset-0 overflow-y-auto px-3 py-2 sm:px-6", WALLPAPER)}
        >
          <ol aria-label="Mensagens" className="mx-auto flex max-w-3xl flex-col pb-2">
            {conversation.messages.map((message, index) => {
              const previous = conversation.messages[index - 1];
              const newDay = hydrated && (!previous || dayOf(previous.at) !== dayOf(message.at));
              const first = !previous || newDay || previous.from !== message.from;
              const fresh = Boolean(known) && !known?.has(message.id);
              return (
                <Fragment key={message.id}>
                  {newDay && (
                    <li className="sticky top-1 z-10 my-2 flex justify-center">
                      <span className="rounded-lg bg-white/90 px-3 py-1 text-xs font-medium text-[#54656f] shadow-xs backdrop-blur dark:bg-[#182229]/90 dark:text-[#8696a0]">
                        {dayLabel(message.at, now)}
                      </span>
                    </li>
                  )}
                  <motion.li
                    initial={fresh && !reduceMotion ? { opacity: 0, y: 12, scale: 0.97 } : false}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    transition={{ type: "spring", stiffness: 420, damping: 32 }}
                    className="flex"
                  >
                    <MessageBubble
                      message={message}
                      menuImageUrl={conversation.menuImageUrl}
                      hydrated={hydrated}
                      first={first}
                    />
                  </motion.li>
                </Fragment>
              );
            })}
            <AnimatePresence>
              {typing && (
                <motion.li
                  key="typing"
                  initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                >
                  <TypingBubble />
                </motion.li>
              )}
            </AnimatePresence>
          </ol>
        </div>
        <AnimatePresence>
          {!pinned && (
            <motion.div
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.8 }}
              className="absolute right-4 bottom-4"
            >
              <Button
                variant="secondary"
                size="icon"
                className="rounded-full shadow-md"
                aria-label="Ir para a última mensagem"
                onClick={() => {
                  const element = scroller.current;
                  element?.scrollTo({ top: element.scrollHeight, behavior: reduceMotion ? "auto" : "smooth" });
                }}
              >
                <ArrowDown />
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <ReplyComposer
        storeId={storeId}
        conversationId={conversation.id}
        windowOpen={!hydrated || windowOpen}
        botActive={!human}
      />

      <Sheet open={details} onOpenChange={setDetails}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-sm">
          <SheetHeader>
            <SheetTitle>Dados do cliente</SheetTitle>
          </SheetHeader>
          <ConversationDetails storeId={storeId} conversation={conversation} />
        </SheetContent>
      </Sheet>
    </section>
  );
}
