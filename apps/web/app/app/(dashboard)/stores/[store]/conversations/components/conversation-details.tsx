"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  Copy,
  Heart,
  Phone,
  ReceiptText,
  ShoppingBag,
  UserRound,
} from "lucide-react";
import type { WhatsAppConversationDetail } from "@react-menu/contracts";
import { Icons } from "@/components/app/icons";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Progress } from "@/components/ui/progress";
import { useCopied } from "@/hooks/use-copied";
import { useHydrated } from "@/hooks/use-hydrated";
import { useNow } from "@/hooks/use-now";
import { useStoreRole } from "@/hooks/use-store-role";
import { callHref, phoneDigits } from "@/lib/phone-links";
import { cn } from "@/lib/utils";
import { useSetConversationBotMutation } from "@/redux/features/conversations/conversationsApi";
import { formatCurrencyBRL } from "@/utils/string";
import { GROW } from "../../components/whatsapp-notices";
import { STATUS } from "../../orders/order-labels";
import { ConversationAvatar } from "./conversation-avatar";
import { atTime, listTime, monthYearOf, timeLeft } from "./chat-time";

const WINDOW_MS = 24 * 60 * 60 * 1000;

const earliest = (a: string | null, b: string) => (a && new Date(a) < new Date(b) ? a : b);

/** A panel section that folds, like a help desk's contact sidebar. */
function Section({
  title,
  icon: Icon,
  children,
  aside,
}: {
  title: string;
  icon: typeof Bot;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <Collapsible defaultOpen className="border-b last:border-b-0">
      <CollapsibleTrigger className="group/section flex w-full items-center gap-2 px-4 py-3 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset">
        <Icon className="size-3.5" aria-hidden />
        <span className="flex-1">{title}</span>
        {aside}
        <ChevronDown
          className="size-4 transition-transform duration-200 group-data-panel-open/section:rotate-180 motion-reduce:transition-none"
          aria-hidden
        />
      </CollapsibleTrigger>
      <CollapsibleContent className={GROW}>
        <div className="flex flex-col gap-2.5 px-4 pb-4">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-xl border bg-muted/30 px-3 py-2">
      <dt className="text-[0.7rem] font-medium tracking-wide text-muted-foreground uppercase">{label}</dt>
      <dd className="text-base font-semibold tabular-nums">{value}</dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

/**
 * The customer beside the conversation (like a help desk's contact panel):
 * who they are and how to reach them, their numbers at the store, who is
 * answering, the 24-hour window, the order being built in the chat and
 * their latest orders.
 */
export function ConversationDetails({ storeId, conversation }: { storeId: string; conversation: WhatsAppConversationDetail }) {
  const hydrated = useHydrated();
  const now = useNow(30_000);
  const [setBot, { isLoading }] = useSetConversationBotMutation();
  const { copied, copy } = useCopied();
  const human = conversation.state === "human";
  const ends = new Date(conversation.windowEndsAt).getTime();
  const open = hydrated && ends > now;
  const left = Math.max(0, Math.min(100, ((ends - now) / WINDOW_MS) * 100));
  const digits = phoneDigits(conversation.fullPhone);
  const { customer } = conversation;
  const role = useStoreRole(storeId);
  // Unknown while the session loads: as the orders page, a manager's view (no rows turning into links).
  const manager = role === "manager" || role === null;

  return (
    <div className="flex flex-col">
      <div className="relative flex flex-col items-center gap-3 overflow-hidden px-4 pt-6 pb-4 text-center">
        {/* A soft wash of the WhatsApp green behind the contact. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-linear-to-b from-whatsapp/15 to-transparent"
        />
        <ConversationAvatar name={conversation.name} size="lg" className="relative ring-4 ring-background" />
        <div className="relative flex flex-col gap-0.5">
          <span className="text-base font-semibold">{conversation.name ?? "Cliente"}</span>
          <span className="flex items-center justify-center gap-1 text-sm text-muted-foreground tabular-nums">
            {conversation.fullPhone}
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => void copy(conversation.fullPhone)}
              aria-label={copied ? "Telefone copiado" : "Copiar telefone"}
            >
              {copied ? <Check /> : <Copy />}
            </Button>
          </span>
          <span className="text-xs text-muted-foreground">
            {hydrated ? `Cliente desde ${monthYearOf(earliest(customer.firstOrderAt, customer.firstContactAt))}` : null}
          </span>
        </div>
        <div className="relative flex gap-2">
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

      <Section title="Na loja" icon={ReceiptText}>
        <dl className="grid grid-cols-2 gap-2">
          <Stat label="Pedidos" value={customer.orders} />
          <Stat label="Gastou" value={formatCurrencyBRL(customer.spent)} />
          <Stat
            label="Ticket médio"
            value={customer.averageTicket === null ? "—" : formatCurrencyBRL(customer.averageTicket)}
          />
          <Stat
            label="Último pedido"
            value={hydrated && customer.lastOrderAt ? listTime(customer.lastOrderAt, now) : "—"}
          />
        </dl>
        {customer.favorites.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Heart className="size-3.5" aria-hidden /> O que mais pede
            </span>
            <ul className="flex flex-wrap gap-1.5">
              {customer.favorites.map((favorite) => (
                <li key={favorite.name}>
                  <Badge variant="secondary">
                    {favorite.name} <span className="text-muted-foreground tabular-nums">×{favorite.quantity}</span>
                  </Badge>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>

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
            <span className="text-xs text-muted-foreground">O automático volta sozinho {atTime(conversation.humanUntil, now)}.</span>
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

      <Section
        title="Pedido no chat"
        icon={ShoppingBag}
        aside={conversation.cartUnits > 0 ? <Badge variant="secondary">{conversation.cartUnits}</Badge> : undefined}
      >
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

      <Section title="Últimos pedidos" icon={ReceiptText}>
        {conversation.orders.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum pedido deste número ainda.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {conversation.orders.map((order) => {
              const row = (
                <>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="font-medium">Pedido #{order.number}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {hydrated ? listTime(order.createdAt, now) : null} · {formatCurrencyBRL(order.total)}
                    </span>
                  </span>
                  <Badge className={STATUS[order.status].tone}>{STATUS[order.status].label}</Badge>
                </>
              );
              // Managers: the history with the order's detail open (the API keeps both to them).
              // Attendants: today's board, where today's orders are (no detail, no other days).
              const today = hydrated && new Date(order.createdAt).toDateString() === new Date(now).toDateString();
              const href = manager
                ? `/app/stores/${storeId}/orders?view=historico&pedido=${order.id}`
                : today
                  ? `/app/stores/${storeId}/orders`
                  : null;
              return (
                <li key={order.id}>
                  {href ? (
                    // The row's text (number, time, total, status) is the link's name.
                    <Link
                      href={href}
                      className="group/order flex items-center gap-2 rounded-lg border p-2 text-sm transition-colors hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                    >
                      {row}
                      <ChevronRight
                        className="size-4 shrink-0 text-muted-foreground transition-transform group-hover/order:translate-x-0.5"
                        aria-hidden
                      />
                    </Link>
                  ) : (
                    <div className="flex items-center gap-2 rounded-lg border p-2 text-sm">{row}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Section>
    </div>
  );
}
