"use client";

import { Bot, Clock3, Phone, ShoppingBag, UserRound } from "lucide-react";
import Link from "next/link";
import type { WhatsAppConversationDetail } from "@react-menu/contracts";
import { Icons } from "@/components/app/icons";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { useHydrated } from "@/hooks/use-hydrated";
import { useNow } from "@/hooks/use-now";
import { callHref, phoneDigits } from "@/lib/phone-links";
import { cn } from "@/lib/utils";
import { useSetConversationBotMutation } from "@/redux/features/conversations/conversationsApi";
import { formatCurrencyBRL } from "@/utils/string";
import { STATUS } from "../../orders/order-labels";
import { ConversationAvatar } from "./conversation-avatar";
import { listTime, timeLeft, timeOf } from "./chat-time";

const WINDOW_MS = 24 * 60 * 60 * 1000;

function Section({ title, icon: Icon, children }: { title: string; icon: typeof Bot; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5" aria-label={title}>
      <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        <Icon className="size-3.5" aria-hidden /> {title}
      </h3>
      {children}
    </section>
  );
}

/**
 * The customer beside the conversation (like a help desk's contact panel):
 * who they are, who is answering, the 24-hour window, the order being built
 * in the chat and their latest orders at the store.
 */
export function ConversationDetails({ storeId, conversation }: { storeId: string; conversation: WhatsAppConversationDetail }) {
  const hydrated = useHydrated();
  const now = useNow(30_000);
  const [setBot, { isLoading }] = useSetConversationBotMutation();
  const human = conversation.state === "human";
  const ends = new Date(conversation.windowEndsAt).getTime();
  const open = hydrated && ends > now;
  const left = Math.max(0, Math.min(100, ((ends - now) / WINDOW_MS) * 100));
  const digits = phoneDigits(conversation.fullPhone);

  return (
    <div className="flex flex-col gap-5 p-4">
      <div className="flex flex-col items-center gap-2 text-center">
        <ConversationAvatar name={conversation.name} size="lg" />
        <div className="flex flex-col">
          <span className="text-base font-semibold">{conversation.name ?? "Cliente"}</span>
          <span className="text-sm text-muted-foreground tabular-nums">{conversation.fullPhone}</span>
        </div>
        <div className="flex gap-2">
          <a
            href={conversation.chatLink}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <Icons.whatsapp /> Abrir no WhatsApp
          </a>
          {digits && (
            <a href={callHref(digits)} className={buttonVariants({ variant: "outline", size: "icon-sm" })} aria-label="Ligar para o cliente">
              <Phone />
            </a>
          )}
        </div>
      </div>

      <Separator />

      <Section title="Atendimento" icon={human ? UserRound : Bot}>
        <div
          className={cn(
            "flex flex-col gap-2 rounded-xl border p-3 text-sm",
            human ? "border-warning/40 bg-warning/5" : "bg-muted/30"
          )}
        >
          <span className="font-medium">{human ? "Com a equipe" : "Atendimento automático respondendo"}</span>
          {human && conversation.handoffReason && <span className="text-muted-foreground">{conversation.handoffReason}</span>}
          {human && hydrated && conversation.humanUntil && (
            <span className="text-xs text-muted-foreground">O automático volta sozinho às {timeOf(conversation.humanUntil)}.</span>
          )}
          <Button
            variant={human ? "default" : "outline"}
            size="sm"
            loading={isLoading}
            onClick={() => void setBot({ storeId, id: conversation.id, action: human ? "resume" : "pause" })}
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
          </Button>
        </div>
      </Section>

      <Section title="Janela de 24 h" icon={Clock3}>
        {hydrated ? (
          <div className="flex flex-col gap-1.5 text-sm">
            <Progress value={open ? left : 0} aria-label="Tempo restante para responder" />
            <span className="text-muted-foreground">
              {open
                ? `Respostas livres por mais ${timeLeft(conversation.windowEndsAt, now)}.`
                : "Fechada: só o cliente pode reabrir escrevendo."}
            </span>
          </div>
        ) : null}
      </Section>

      <Section title="Pedido montando no chat" icon={ShoppingBag}>
        {!conversation.cart ? (
          <p className="text-sm text-muted-foreground">Nada no carrinho agora.</p>
        ) : conversation.cart.problem ? (
          <p className="text-sm text-destructive">{conversation.cart.problem}</p>
        ) : (
          <div className="flex flex-col gap-1.5 text-sm">
            {conversation.cart.lines.map((line, index) => (
              <div key={index} className="flex justify-between gap-3">
                <span className="min-w-0">
                  <span className="font-medium tabular-nums">{line.quantity}×</span> {line.name}
                  {line.details.length > 0 && (
                    <span className="block text-xs text-muted-foreground">{line.details.join(" · ")}</span>
                  )}
                </span>
                <span className="shrink-0 tabular-nums">{formatCurrencyBRL(line.total)}</span>
              </div>
            ))}
            <div className="flex justify-between border-t pt-1.5 font-semibold">
              <span>Total</span>
              <span className="tabular-nums">{formatCurrencyBRL(conversation.cart.total)}</span>
            </div>
          </div>
        )}
      </Section>

      <Section title="Últimos pedidos" icon={ShoppingBag}>
        {conversation.orders.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum pedido deste número ainda.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {conversation.orders.map((order) => (
              <li key={order.id} className="flex items-center justify-between gap-2 rounded-lg border p-2 text-sm">
                <span className="flex flex-col">
                  <span className="font-medium">Pedido #{order.number}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {hydrated ? listTime(order.createdAt, now) : null} · {formatCurrencyBRL(order.total)}
                  </span>
                </span>
                <Badge className={STATUS[order.status].tone}>{STATUS[order.status].label}</Badge>
              </li>
            ))}
          </ul>
        )}
        <Link href={`/app/stores/${storeId}/orders`} className={buttonVariants({ variant: "ghost", size: "sm", className: "self-start" })}>
          Ver quadro de pedidos
        </Link>
      </Section>
    </div>
  );
}
