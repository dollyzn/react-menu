"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "motion/react-sync";
import { ArrowRight, CornerDownLeft, Lightbulb, RefreshCw, ScrollText, Sparkles } from "lucide-react";
import type { WhatsAppConversationDetail } from "@react-menu/contracts";
import { PipoAvatar } from "@/components/app/assistant/pipo-avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useHydrated } from "@/hooks/use-hydrated";
import { useStoreRole } from "@/hooks/use-store-role";
import { ASSISTANT_NAME, type PipoMood } from "@/lib/pipo";
import { useAskConversationCopilotMutation } from "@/redux/features/conversations/conversationsApi";
import { errorCode, getErrorMessage } from "@/utils/get-error-message";
import { timeOf } from "./chat-time";

const PROBLEMS: Record<string, string> = {
  E_ASSISTANT_LIMIT: "A loja usou todas as mensagens do Pipo de hoje. Amanhã ele volta a ler as conversas.",
  E_ASSISTANT_DISABLED: "O Pipo está desligado nesta loja.",
};

/**
 * Pipo beside the conversation, for the person answering: what it is about,
 * what is left to do and up to three answers to start from ("Usar" puts one
 * in the reply box, to be edited before sending). Read once when it opens;
 * messages that arrive later offer to read it again (each reading is one of
 * the store's Pipo messages of the day; the same conversation again costs
 * nothing: the API keeps the last reading).
 */
export function CopilotPanel({
  storeId,
  conversation,
  onUse,
}: {
  storeId: string;
  conversation: WhatsAppConversationDetail;
  onUse: (text: string) => void;
}) {
  const hydrated = useHydrated();
  const reduceMotion = useReducedMotion();
  const role = useStoreRole(storeId);
  const [ask, { data: fresh, error, isLoading }] = useAskConversationCopilotMutation();
  // The last reading that came: a mutation forgets it while the next one runs (and if it
  // fails), and reading again should dim it and say why, not blank it.
  const [data, setData] = useState(fresh);
  if (fresh && fresh !== data) setData(fresh);
  const enabled = conversation.copilot;
  const lastId = conversation.messages.at(-1)?.id ?? null;
  const hasMessages = lastId !== null;
  const id = conversation.id;

  // Read when it opens (one panel per conversation: keyed by id).
  useEffect(() => {
    if (enabled && hasMessages) void ask({ storeId, id });
  }, [ask, storeId, id, enabled, hasMessages]);

  if (!enabled) {
    return (
      <Intro mood="sleeping" title={`${ASSISTANT_NAME} ainda não lê as conversas`}>
        <p>
          Ele resume a conversa e sugere respostas usando o modelo de IA da loja, o mesmo do assistente.
          {role === "manager" ? " Escolha um modelo em Loja › Assistente." : " Peça a um gerente para escolher um modelo."}
        </p>
        {role === "manager" && (
          <Link
            href={`/app/stores/${storeId}?aba=assistente`}
            className={buttonVariants({ variant: "outline", size: "sm", className: "self-center" })}
          >
            Configurar o assistente <ArrowRight />
          </Link>
        )}
      </Intro>
    );
  }

  if (!hasMessages) {
    return (
      <Intro mood="idle" title="Nada para ler ainda">
        <p>Quando o cliente escrever, {ASSISTANT_NAME} resume a conversa e sugere respostas aqui.</p>
      </Intro>
    );
  }

  const code = errorCode(error);
  const stale = Boolean(data && data.upTo !== lastId);
  const mood: PipoMood = isLoading ? "thinking" : error ? "error" : stale ? "listening" : "idle";
  const read = (refresh: boolean) => void ask({ storeId, id, refresh });

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-center gap-3">
        <PipoAvatar mood={mood} size={48} floorShadow={false} className="shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="font-semibold">{ASSISTANT_NAME}</span>
          <span aria-live="polite" className="text-xs text-muted-foreground">
            {isLoading ? (
              <span className="shimmer motion-reduce:shimmer-none">Lendo a conversa…</span>
            ) : error ? (
              "Não consegui ler agora"
            ) : data && hydrated ? (
              `Leu até ${timeOf(data.generatedAt)} · ${data.model}`
            ) : null}
          </span>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => read(!stale)}
          disabled={isLoading}
          aria-label="Ler a conversa de novo"
        >
          <RefreshCw className={isLoading ? "animate-spin motion-reduce:animate-none" : undefined} />
        </Button>
      </div>

      <AnimatePresence initial={false}>
        {stale && !isLoading && (
          <motion.button
            key="stale"
            type="button"
            onClick={() => read(false)}
            initial={reduceMotion ? false : { opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-left text-sm text-primary transition-colors hover:bg-primary/10 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <Sparkles className="size-4 shrink-0" aria-hidden />
            <span className="flex-1">Chegaram mensagens novas. Ler de novo?</span>
            <ArrowRight className="size-4 shrink-0" aria-hidden />
          </motion.button>
        )}
      </AnimatePresence>

      {isLoading && !data ? (
        <div className="flex flex-col gap-3" aria-hidden>
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-16 w-full rounded-xl" />
          <Skeleton className="h-16 w-full rounded-xl" />
        </div>
      ) : error && !data ? (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm">
          <p>{PROBLEMS[String(code)] ?? getErrorMessage(error, "Não consegui ler a conversa.")}</p>
          {code !== "E_ASSISTANT_LIMIT" && (
            <Button variant="outline" size="sm" onClick={() => read(false)}>
              Tentar de novo
            </Button>
          )}
        </div>
      ) : data ? (
        <div className={isLoading ? "flex flex-col gap-4 opacity-60 transition-opacity" : "flex flex-col gap-4 transition-opacity"}>
          {error && (
            <p className="rounded-lg bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {PROBLEMS[String(code)] ?? "Não consegui ler de novo; abaixo, a última leitura."}
            </p>
          )}
          <Block icon={ScrollText} title="Resumo">
            <p className="text-sm leading-relaxed">{data.summary}</p>
          </Block>
          {data.nextStep && (
            <Block icon={Lightbulb} title="Próximo passo">
              <p className="rounded-xl border border-warning/30 bg-warning/5 px-3 py-2 text-sm">{data.nextStep}</p>
            </Block>
          )}
          {data.replies.length > 0 && (
            <Block icon={CornerDownLeft} title="Sugestões de resposta">
              <ul className="flex flex-col gap-2">
                {data.replies.map((reply, index) => (
                  <motion.li
                    key={`${data.upTo}:${index}`}
                    initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: index * 0.08, type: "spring", stiffness: 380, damping: 30 }}
                  >
                    <button
                      type="button"
                      onClick={() => onUse(reply)}
                      className="group/reply flex w-full flex-col gap-1.5 rounded-xl rounded-tr-sm border bg-[#d9fdd3]/70 px-3 py-2 text-left text-sm text-[#111b21] shadow-xs transition-[background-color,box-shadow,translate] hover:bg-[#d9fdd3] hover:shadow-sm focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none active:translate-y-px dark:bg-[#005c4b]/70 dark:text-[#e9edef] dark:hover:bg-[#005c4b]"
                    >
                      <span className="whitespace-pre-line">{reply}</span>
                      <span className="flex items-center gap-1 self-end text-xs font-medium text-[#008069] opacity-80 group-hover/reply:opacity-100 dark:text-[#25d366]">
                        Usar na resposta <CornerDownLeft className="size-3.5" aria-hidden />
                      </span>
                    </button>
                  </motion.li>
                ))}
              </ul>
            </Block>
          )}
          <p className="text-xs text-muted-foreground">
            {ASSISTANT_NAME} pode errar: confira antes de enviar. O cliente não vê nada disto.
          </p>
        </div>
      ) : null}
    </div>
  );
}

function Block({ icon: Icon, title, children }: { icon: typeof ScrollText; title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        <Icon className="size-3.5" aria-hidden /> {title}
      </h3>
      {children}
    </section>
  );
}

function Intro({ mood, title, children }: { mood: PipoMood; title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-10 text-center text-sm text-muted-foreground">
      <PipoAvatar mood={mood} size={96} />
      <span className="text-base font-semibold text-foreground">{title}</span>
      {children}
    </div>
  );
}
