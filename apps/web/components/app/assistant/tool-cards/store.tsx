"use client";

import type {
  AssistantCancelRequests,
  AssistantPartners,
  AssistantStoreStatus,
  AssistantWhatsAppStatus,
} from "@react-menu/contracts";
import { Badge } from "@/components/ui/badge";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { KIND as WHATSAPP_KIND } from "@/app/app/(dashboard)/stores/[store]/components/whatsapp-message-log";
import { formatDay } from "@/lib/report-period";
import { DAY_SHORT, dayHours, WEEK_ORDER } from "@/lib/opening-hours";
import { formatCurrencyBRL } from "@/utils/string";
import { Figure, ResultCard, time } from "./result-card";

/** Pipo's cards about the store: whether it is open, its partners and its WhatsApp. */

const STORE_STATUS: Record<AssistantStoreStatus["status"], string> = {
  open: "Aberta",
  closed: "Fechada",
  maintenance: "Em manutenção",
};

export function StoreStatusCard({ data }: { data: AssistantStoreStatus }) {
  const when = data.isOpen ? (data.closesAt ? `até ${time(data.closesAt)}` : null) : data.opensAt ? `abre às ${time(data.opensAt)}` : null;
  return (
    <ResultCard title="Loja" description={data.scheduleEnabled ? "Segue o horário de funcionamento" : "Aberta e fechada à mão"}>
      <div className="grid grid-cols-2 gap-2">
        <Figure label="Pedidos online" value={data.isOpen ? "Recebendo" : "Fechados"}>
          {when && <span className="text-xs text-muted-foreground">{when}</span>}
        </Figure>
        <Figure label="Tempo de retirada" value={`${data.pickupEtaMinutes} min`}>
          <span className="text-xs text-muted-foreground">Status: {STORE_STATUS[data.status]}</span>
        </Figure>
      </div>
      {/* Conversations saved before the hours came in don't have them. */}
      {data.openingHours && data.openingHours.length > 0 && (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          {WEEK_ORDER.map((day) => (
            <div key={day} className="contents">
              <dt className="text-muted-foreground">{DAY_SHORT[day]}</dt>
              <dd className="tabular-nums">{dayHours(data.openingHours, day)}</dd>
            </div>
          ))}
        </dl>
      )}
    </ResultCard>
  );
}

/** Partners in a period: sales, commission, what is to pay (ADR 0024). */
export function PartnersCard({ data }: { data: AssistantPartners }) {
  const toPay = data.partners.reduce((sum, partner) => sum + partner.toPay.amount, 0);
  return (
    <ResultCard
      title="Parceiros"
      description={`${formatDay(data.period.from)} a ${formatDay(data.period.to)} · ${formatCurrencyBRL(toPay)} de comissão a pagar`}
    >
      {data.partners.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum parceiro cadastrado.</p>
      ) : (
        <ItemGroup className="gap-1">
          {data.partners.map((partner) => (
            <Item key={partner.id} variant="muted" size="xs">
              <ItemContent className="min-w-0">
                <ItemTitle className="w-full">
                  <span className="truncate">{partner.name}</span>
                  {partner.paused && <Badge variant="outline" className="text-warning">Pausado</Badge>}
                </ItemTitle>
                <ItemDescription className="line-clamp-1">
                  {partner.rule} · {partner.orders === 1 ? "1 pedido" : `${partner.orders} pedidos`}
                </ItemDescription>
              </ItemContent>
              <div className="flex shrink-0 flex-col items-end text-xs tabular-nums">
                <span className="font-semibold">{formatCurrencyBRL(partner.sales)}</span>
                <span className={partner.toPay.amount ? "text-success" : "text-muted-foreground"}>
                  a pagar {formatCurrencyBRL(partner.toPay.amount)}
                </span>
              </div>
            </Item>
          ))}
        </ItemGroup>
      )}
    </ResultCard>
  );
}

/** Cancellations partners asked, waiting for a manager. */
export function CancelRequestsCard({ data }: { data: AssistantCancelRequests }) {
  return (
    <ResultCard
      title="Cancelamentos pedidos"
      description={data.requests.length === 1 ? "1 esperando um gerente" : `${data.requests.length} esperando um gerente`}
    >
      {data.requests.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum pedido de cancelamento esperando.</p>
      ) : (
        <ItemGroup className="gap-1">
          {data.requests.map((request) => (
            <Item key={`${request.date}-${request.number}`} variant="muted" size="xs">
              <ItemContent className="min-w-0">
                <ItemTitle className="w-full">
                  <span className="tabular-nums text-muted-foreground">#{request.number}</span>
                  <span className="truncate">{request.customerName}</span>
                  {request.partnerName && (
                    <span className="shrink-0 rounded-full bg-partner/15 px-1.5 text-[0.7rem] text-partner">{request.partnerName}</span>
                  )}
                </ItemTitle>
                <ItemDescription className="line-clamp-2">“{request.reason}”</ItemDescription>
              </ItemContent>
              <span className="shrink-0 text-xs font-medium tabular-nums">{formatCurrencyBRL(request.total)}</span>
            </Item>
          ))}
        </ItemGroup>
      )}
    </ResultCard>
  );
}

/** The store's WhatsApp: problems first, then the notices and how today's messages went. */
export function WhatsAppCard({ data }: { data: AssistantWhatsAppStatus }) {
  const sent = data.today.sent + data.today.delivered + data.today.read;
  const problem = data.broken
    ? "O token parou de funcionar: conecte o WhatsApp de novo."
    : data.paymentIssue
      ? "A Meta recusou mensagens pelo pagamento: cadastre um meio de pagamento no Gerenciador do WhatsApp."
      : null;
  return (
    <ResultCard
      title={`WhatsApp ${data.number}`}
      description={[data.name, data.coexistence ? "também no app do WhatsApp Business" : null].filter(Boolean).join(" · ")}
    >
      {problem && (
        <p role="status" className="rounded-lg bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
          {problem}
        </p>
      )}
      <div className="grid grid-cols-3 gap-2">
        <Figure label="Enviadas hoje" value={String(sent)} />
        <Figure label="Lidas" value={String(data.today.read)} />
        <Figure label="Falharam" value={String(data.today.failed)} />
      </div>
      <ItemGroup className="gap-1">
        {data.notices.map((notice) => (
          <Item key={notice.kind} variant="muted" size="xs">
            <ItemContent className="min-w-0">
              <ItemTitle className="w-full">
                <span className="truncate">{notice.label}</span>
              </ItemTitle>
              <ItemDescription className="line-clamp-1">{notice.when}</ItemDescription>
            </ItemContent>
            <span className="flex shrink-0 items-center gap-1.5">
              <Badge variant={notice.enabled && data.notifyOrders ? "outline" : "secondary"}>
                {notice.enabled && data.notifyOrders ? "Ligado" : "Desligado"}
              </Badge>
            </span>
          </Item>
        ))}
      </ItemGroup>
      <div className="flex flex-wrap gap-1.5">
        <Badge variant={data.notifyOrders ? "outline" : "secondary"}>
          {data.notifyOrders ? "Avisos de pedido ligados" : "Avisos de pedido desligados"}
        </Badge>
        <Badge variant={data.customerLogin ? "outline" : "secondary"}>
          {data.customerLogin ? "Histórico pelo WhatsApp ligado" : "Histórico pelo WhatsApp desligado"}
        </Badge>
      </div>
      {data.failures.length > 0 && (
        <ItemGroup className="gap-1">
          {data.failures.map((failure, index) => (
            <Item key={`${failure.at}-${index}`} variant="muted" size="xs">
              <ItemContent className="min-w-0">
                <ItemTitle className="w-full">
                  {failure.orderNumber !== null && <span className="tabular-nums text-muted-foreground">#{failure.orderNumber}</span>}
                  <span className="truncate">{WHATSAPP_KIND[failure.kind]}</span>
                </ItemTitle>
                <ItemDescription className="line-clamp-2 text-destructive">{failure.errorTitle ?? "Falhou"}</ItemDescription>
              </ItemContent>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{time(failure.at)}</span>
            </Item>
          ))}
        </ItemGroup>
      )}
    </ResultCard>
  );
}
