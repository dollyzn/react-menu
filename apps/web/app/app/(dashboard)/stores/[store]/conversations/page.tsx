"use client";

import { useParams } from "next/navigation";
import { ArrowLeft, Bot, Mic, UserRound } from "lucide-react";
import type { WhatsAppConversationDetail, WhatsAppConversationSummary } from "@react-menu/contracts";
import { Icons } from "@/components/app/icons";
import { PageHeader } from "@/components/app/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useHydrated } from "@/hooks/use-hydrated";
import { useNow } from "@/hooks/use-now";
import { useQueryParam } from "@/hooks/use-query-param";
import { timeAgo } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import {
  useGetConversationQuery,
  useGetConversationsQuery,
  useSetConversationBotMutation,
} from "@/redux/features/conversations/conversationsApi";

/** New messages arrive by the webhook, not realtime: the page asks again. */
const POLL_MS = 15_000;

const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

function StateBadge({ conversation }: { conversation: WhatsAppConversationSummary }) {
  return conversation.state === "human" ? (
    <Badge className="bg-warning/15 text-warning">
      <UserRound /> Esperando alguém
    </Badge>
  ) : (
    <Badge variant="secondary">
      <Bot /> Atendimento automático
    </Badge>
  );
}

/**
 * Conversas (front of house; ADR 0030): the customers who wrote to the
 * store's WhatsApp. The attendant pauses itself on a conversation when the
 * customer asks for a person; here someone answers from the store's own
 * WhatsApp and gives it back to the bot (or takes one over).
 */
export default function ConversationsPage() {
  const { store: storeId } = useParams<{ store: string }>();
  const [selected, setSelected] = useQueryParam("conversa");
  const [filter, setFilter] = useQueryParam("filtro");
  const human = filter === "esperando";
  const { data, isLoading, isError, refetch } = useGetConversationsQuery(
    { storeId, human },
    { pollingInterval: POLL_MS, skipPollingIfUnfocused: true }
  );

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <PageHeader
        title="Conversas"
        description="Quem escreveu para o WhatsApp da loja. Quando o cliente pede uma pessoa, o atendimento automático para naquela conversa e avisa a equipe."
      />

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <section aria-label="Lista de conversas" className={cn("flex min-w-0 flex-col gap-3", selected && "max-lg:hidden")}>
          <ToggleGroup
            aria-label="Mostrar"
            value={[human ? "esperando" : "todas"]}
            onValueChange={(next) => next[0] && setFilter(next[0] === "esperando" ? "esperando" : null)}
            variant="outline"
            size="sm"
            spacing={0}
          >
            <ToggleGroupItem value="todas" className="flex-1">
              Todas
            </ToggleGroupItem>
            <ToggleGroupItem value="esperando" className="flex-1">
              Esperando alguém
            </ToggleGroupItem>
          </ToggleGroup>

          {isLoading ? (
            <div className="flex flex-col gap-2">
              {[0, 1, 2].map((key) => (
                <Skeleton key={key} className="h-20 w-full rounded-2xl" />
              ))}
            </div>
          ) : isError ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyTitle>Não consegui carregar as conversas</EmptyTitle>
              </EmptyHeader>
              <Button variant="outline" size="sm" onClick={() => void refetch()}>
                Tentar de novo
              </Button>
            </Empty>
          ) : !data?.length ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Icons.whatsapp />
                </EmptyMedia>
                <EmptyTitle>{human ? "Ninguém esperando" : "Nenhuma conversa ainda"}</EmptyTitle>
                <EmptyDescription>
                  {human
                    ? "Quando um cliente pedir uma pessoa, a conversa aparece aqui."
                    : "As conversas aparecem quando o atendimento automático está ligado (Loja › WhatsApp) e um cliente escreve."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ul className="flex flex-col gap-2">
              {data.map((conversation) => (
                <li key={conversation.id}>
                  <ConversationRow
                    conversation={conversation}
                    active={conversation.id === selected}
                    onOpen={() => setSelected(conversation.id)}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>

        {selected ? (
          <ConversationDetail storeId={storeId} id={selected} onBack={() => setSelected(null)} />
        ) : (
          <Empty className="border max-lg:hidden">
            <EmptyHeader>
              <EmptyTitle>Escolha uma conversa</EmptyTitle>
              <EmptyDescription>As mensagens do cliente e as respostas do atendimento aparecem aqui.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </div>
    </div>
  );
}

function ConversationRow({
  conversation,
  active,
  onOpen,
}: {
  conversation: WhatsAppConversationSummary;
  active: boolean;
  onOpen: () => void;
}) {
  const hydrated = useHydrated();
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active || undefined}
      className={cn(
        "flex w-full flex-col gap-1.5 rounded-2xl border bg-card p-3 text-left text-sm transition-colors hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
        active && "border-primary bg-primary/5",
        conversation.state === "human" && !active && "border-warning/50"
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="truncate font-medium">{conversation.name ?? conversation.phone}</span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {hydrated ? timeAgo(conversation.lastInboundAt) : null}
        </span>
      </span>
      {conversation.lastText && <span className="line-clamp-2 text-muted-foreground">{conversation.lastText}</span>}
      <span className="flex flex-wrap items-center gap-1.5">
        <StateBadge conversation={conversation} />
        {conversation.cartUnits > 0 && (
          <Badge variant="outline">
            {conversation.cartUnits} {conversation.cartUnits === 1 ? "item" : "itens"} no pedido
          </Badge>
        )}
      </span>
    </button>
  );
}

function ConversationDetail({ storeId, id, onBack }: { storeId: string; id: string; onBack: () => void }) {
  const { data, isLoading, isError } = useGetConversationQuery(
    { storeId, id },
    { pollingInterval: POLL_MS, skipPollingIfUnfocused: true }
  );
  const [setBot, { isLoading: saving }] = useSetConversationBotMutation();

  return (
    <section aria-label="Conversa" className="flex min-w-0 flex-col gap-3 rounded-2xl border bg-card p-4">
      <Button variant="ghost" size="sm" className="self-start lg:hidden" onClick={onBack}>
        <ArrowLeft /> Conversas
      </Button>
      {isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : isError || !data ? (
        <p className="text-sm text-muted-foreground">Conversa não encontrada.</p>
      ) : (
        <>
          <DetailHeader conversation={data} />
          <div className="flex flex-wrap gap-2">
            {data.chatLink && (
              <a
                href={data.chatLink}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonVariants({ size: "sm", className: "bg-whatsapp text-whatsapp-foreground hover:bg-whatsapp/90" })}
              >
                <Icons.whatsapp /> Responder no WhatsApp
              </a>
            )}
            {data.state === "human" ? (
              <Button
                variant="outline"
                size="sm"
                loading={saving}
                onClick={() => void setBot({ storeId, id, action: "resume" })}
              >
                <Bot /> Devolver ao atendimento automático
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                loading={saving}
                onClick={() => void setBot({ storeId, id, action: "pause" })}
              >
                <UserRound /> Assumir a conversa
              </Button>
            )}
          </div>
          <MessageList messages={data.messages} />
        </>
      )}
    </section>
  );
}

function DetailHeader({ conversation }: { conversation: WhatsAppConversationDetail }) {
  const hydrated = useHydrated();
  const now = useNow();
  const windowOpen = new Date(conversation.windowEndsAt).getTime() > now;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">{conversation.name ?? conversation.phone}</h2>
        <StateBadge conversation={conversation} />
      </div>
      <p className="text-sm text-muted-foreground tabular-nums">
        {conversation.name && `${conversation.phone} · `}
        {hydrated &&
          (windowOpen
            ? `Respostas liberadas até ${timeOf(conversation.windowEndsAt)}`
            : "Mais de 24 h sem mensagem do cliente: só ele pode reabrir a conversa")}
      </p>
      {conversation.state === "human" && (
        <p className="text-sm">
          {conversation.handoffReason && `${conversation.handoffReason} `}
          O atendimento automático está parado nesta conversa
          {hydrated && conversation.humanUntil && ` e volta sozinho às ${timeOf(conversation.humanUntil)}`}.
        </p>
      )}
    </div>
  );
}

function MessageList({ messages }: { messages: WhatsAppConversationDetail["messages"] }) {
  const hydrated = useHydrated();
  if (!messages.length) return <p className="text-sm text-muted-foreground">Nenhuma mensagem guardada.</p>;
  return (
    <ol className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto rounded-xl bg-muted/40 p-3" aria-label="Mensagens">
      {messages.map((message) => (
        <li
          key={message.id}
          className={cn(
            "flex max-w-[85%] flex-col gap-0.5 rounded-2xl px-3 py-2 text-sm shadow-xs",
            message.from === "customer" ? "self-start bg-background" : "self-end bg-whatsapp/15"
          )}
        >
          <span className="sr-only">{message.from === "customer" ? "Cliente:" : "Atendimento automático:"}</span>
          {message.audio && (
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <Mic /> Áudio transcrito
            </span>
          )}
          <span className="break-words whitespace-pre-line">{message.text}</span>
          <span className="self-end text-[0.7rem] text-muted-foreground tabular-nums">
            {hydrated ? timeOf(message.at) : null}
          </span>
        </li>
      ))}
    </ol>
  );
}
