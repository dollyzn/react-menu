"use client";

import { Icons } from "@/components/app/icons";
import { addonsBesidesName, lineName } from "@/lib/order-line";
import { StaffNotes } from "@/components/app/staff-notes";
import { useState } from "react";
import type { Order } from "@react-menu/contracts";
import { format, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import { AlertTriangle, Ban, Banknote, ExternalLink, Phone, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { AskPipo } from "@/components/app/assistant/ask-pipo";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useGetOrderQuery, useRefundOrderMutation } from "@/redux/features/order/orderApi";
import { useStoreRole } from "@/hooks/use-store-role";
import { hasOrderDiscount, LineDiscount, LinePromotion, OrderDiscountLines } from "@/components/app/discounts/order-discount-lines";
import { formatCurrencyBRL, formatPhoneBR } from "@/utils/string";
import { cn } from "@/lib/utils";
import { ATTEMPT, CHANNEL, PAYMENT, STATUS, paymentSummary } from "./order-labels";
import { CancelOrderDialog } from "./cancel-order-dialog";
import { callHref, phoneDigits, whatsAppHref } from "@/lib/phone-links";
import { DeliverOrderButton } from "./deliver-order-button";
import { addonLabels } from "@/lib/addon-label";
import { useLastValue } from "@/hooks/use-last-value";
import { COUNTER_METHODS } from "@/components/app/payments/counter-methods";
import { ReceivePayment } from "./receive-payment";
import { CancelRequestBanner } from "./cancel-request-banner";

const ACTIVE = new Set(["pending_payment", "received", "preparing", "ready"]);

/** Everything about one order, with its timeline and the counter actions. */
export function OrderDetailSheet({
  storeId,
  orderId,
  canOperate,
  onClose,
}: {
  storeId: string;
  orderId: string | null;
  canOperate: boolean;
  onClose: () => void;
}) {
  // While the sheet slides out it keeps showing the order it had.
  const shownId = useLastValue(orderId);
  const { data: order, isFetching } = useGetOrderQuery(
    { storeId, orderId: shownId ?? "" },
    { skip: !shownId }
  );
  const [receiving, setReceiving] = useState(false);
  const [refund, { isLoading: refunding }] = useRefundOrderMutation();
  const isManager = useStoreRole(storeId) === "manager";
  const [confirmCancel, setConfirmCancel] = useState(false);

  const show = order && order.id === shownId ? order : null;
  // A partner's order (ADR 0024): paid only on the partner's machine; a
  // cancellation asked waits for a manager before it is handed over.
  const partnerOrder = show?.channel === "partner";
  const cancelRequested = Boolean(show?.cancelRequest);
  const cardFeePaid = (show?.receipts ?? []).reduce((sum, receipt) => sum + (receipt.fee ?? 0), 0);
  const phone = phoneDigits(show?.customerPhone);

  return (
    <Sheet open={Boolean(orderId)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 sm:max-w-md">
        {!show ? (
          <div className="flex flex-col gap-3 p-4" aria-busy={isFetching}>
            <SheetHeader className="p-0">
              <SheetTitle>Carregando pedido…</SheetTitle>
              <SheetDescription className="sr-only">Detalhes do pedido</SheetDescription>
            </SheetHeader>
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-40 rounded-xl" />
          </div>
        ) : (
          <>
            <SheetHeader className="border-b">
              <div className="flex items-center gap-3">
                <SheetTitle className="text-3xl font-black tabular-nums">#{show.number}</SheetTitle>
                <span className={cn("rounded-full px-2.5 py-1 text-xs font-semibold", STATUS[show.status].tone)}>
                  {STATUS[show.status].label}
                </span>
                {/* Clear of the sheet's close button. */}
                <AskPipo
                  managers
                  about={`o pedido #${show.number}`}
                  className="mr-8 ml-auto"
                  // This sheet would stay over Pipo's (modal, opened later).
                  onAsk={onClose}
                  questions={[
                    `O que aconteceu com o pedido #${show.number}?`,
                    `Quanto tempo o pedido #${show.number} levou para ficar pronto?`,
                    `${show.customerName} já fez outros pedidos?`,
                  ]}
                />
              </div>
              <SheetDescription>
                {format(parseISO(show.createdAt), "EEEE, dd/MM 'às' HH:mm", { locale: ptBR })}
              </SheetDescription>
            </SheetHeader>

            <div className="relative flex flex-1 flex-col gap-5 overflow-y-auto p-4">
              {/* First thing on the sheet (the notification opens it for this). */}
              <CancelRequestBanner order={show} storeId={storeId} canDecide={isManager} className="" />
              <section aria-label="Cliente" className="rounded-xl border p-3">
                <p className="font-semibold">{show.customerName}</p>
                <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground">
                  <ChannelLabel order={show} /> ·{" "}
                  {/* How it will be paid, until it is (then the summary says how it was). */}
                  {show.paymentStatus !== "paid" && show.paymentStatus !== "refunded" && (
                    <>
                      {show.counterMethod ? COUNTER_METHODS[show.counterMethod].label : PAYMENT[show.paymentMethod]} ·{" "}
                    </>
                  )}
                  <span className={paymentSummary(show).tone}>{paymentSummary(show).label}</span>
                </p>
                {/* Who received a counter payment, and when. */}
                {show.paidBy && show.paidAt && (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Recebido por {show.paidBy.name ?? "alguém da equipe"} às {format(parseISO(show.paidAt), "HH:mm")}
                  </p>
                )}
                {phone && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <a href={callHref(phone)} className={buttonVariants({ variant: "outline", size: "sm" })}>
                      <Phone /> {formatPhoneBR(phone)}
                    </a>
                    <a
                      href={whatsAppHref(phone)}
                      target="_blank"
                      rel="noreferrer"
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                    >
                      <Icons.whatsapp /> WhatsApp
                    </a>
                  </div>
                )}
              </section>

              <section aria-label="Itens">
                <ul className="divide-y rounded-xl border">
                  {show.items.map((line) => (
                    <li key={line.id} className="flex justify-between gap-3 p-3 text-sm">
                      <div className="min-w-0">
                        <p className="font-medium">
                          <span className="tabular-nums">{line.quantity}×</span> {lineName(line)}
                        </p>
                        {addonsBesidesName(line).length > 0 && (
                          <p className="text-xs text-muted-foreground">+ {addonLabels(addonsBesidesName(line)).join(", ")}</p>
                        )}
                        <StaffNotes
                          item={line.notes}
                          order={show.notes && show.items.length === 1 ? [{ text: show.notes }] : []}
                          className="mt-1"
                        />
                        <LinePromotion line={line} />
                        <LineDiscount line={line} showReason />
                        {line.addedAt && (
                          <p className="text-xs text-muted-foreground tabular-nums">
                            Adicionado às {format(parseISO(line.addedAt), "HH:mm")}
                          </p>
                        )}
                        {line.requiresPreparation && show.status === "preparing" && (
                          <p className="text-xs text-muted-foreground tabular-nums">
                            {line.preparedQuantity} de {line.quantity} prontos
                          </p>
                        )}
                      </div>
                      <span className="shrink-0 tabular-nums">{formatCurrencyBRL(line.total)}</span>
                    </li>
                  ))}
                  {hasOrderDiscount(show) && (
                    <li className="p-3">
                      <OrderDiscountLines order={show} showReason />
                      {show.manualDiscount > 0 && show.manualDiscountBy && (
                        <p className="mt-1 text-xs text-muted-foreground">Desconto dado por {show.manualDiscountBy.name ?? "alguém da equipe"}</p>
                      )}
                      {show.surcharge > 0 && show.surchargeBy && (
                        <p className="mt-1 text-xs text-muted-foreground">Adicional por {show.surchargeBy.name ?? "alguém da equipe"}</p>
                      )}
                    </li>
                  )}
                  <li className="flex justify-between p-3 font-semibold">
                    <span>Total</span>
                    <span className="tabular-nums">{show.total === 0 ? "Cortesia" : formatCurrencyBRL(show.total)}</span>
                  </li>
                  {cardFeePaid > 0 && (
                    // Paid on top by the customer: covers the gateway's fee, not part of the sale.
                    <li className="flex justify-between gap-3 p-3 text-muted-foreground">
                      <span>Taxa do cartão paga pelo cliente</span>
                      <span className="tabular-nums">+ {formatCurrencyBRL(cardFeePaid)}</span>
                    </li>
                  )}
                </ul>
                {show.notes && show.items.length > 1 && <StaffNotes order={[{ text: show.notes }]} className="mt-2" />}
              </section>

              {/* Paid in more than one go (items added later): each amount, how, and who took it. */}
              {show.receipts && show.receipts.length > 1 && (
                <section aria-labelledby="order-receipts" className="flex flex-col gap-2">
                  <h3 id="order-receipts" className="text-sm font-semibold">
                    Recebimentos
                  </h3>
                  <ul className="divide-y rounded-xl border text-sm">
                    {show.receipts.map((receipt, index) => (
                      <li key={index} className="flex items-center justify-between gap-3 p-3">
                        <span className="min-w-0">
                          {receipt.counterMethod
                            ? `${COUNTER_METHODS[receipt.counterMethod].label} no balcão`
                            : PAYMENT[receipt.paymentMethod]}
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {" "}
                            · {format(parseISO(receipt.receivedAt), "HH:mm")}
                            {receipt.receivedBy?.name && ` · ${receipt.receivedBy.name}`}
                          </span>
                        </span>
                        <span className="shrink-0 font-medium tabular-nums">{formatCurrencyBRL(receipt.amount)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {(show.refundPending || (show.payments && show.payments.length > 0)) && (
                <section aria-labelledby="order-payments" className="flex flex-col gap-2">
                  <h3 id="order-payments" className="text-sm font-semibold">
                    Pagamento online
                  </h3>
                  {show.refundPending && (
                    <div className="flex flex-col gap-2 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
                      <p className="flex items-start gap-2 font-medium text-warning">
                        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                        Reembolso pendente: o pedido foi cancelado, mas o valor ainda não voltou para o cliente.
                      </p>
                      {isManager ? (
                        <Button
                          size="sm"
                          variant="outline"
                          loading={refunding}
                          onClick={async () => {
                            try {
                              await refund({ storeId, orderId: show.id }).unwrap();
                              toast.success(`Pedido #${show.number} reembolsado`);
                            } catch {
                              // baseApi shows the gateway's answer.
                            }
                          }}
                        >
                          <Undo2 /> Reembolsar agora
                        </Button>
                      ) : (
                        <p className="text-xs text-muted-foreground">Peça a um gerente para reembolsar.</p>
                      )}
                    </div>
                  )}
                  {show.payments && show.payments.length > 0 && (
                    <ul className="divide-y rounded-xl border text-sm">
                      {show.payments.map((payment, index) => (
                        <li key={index} className="flex items-center justify-between gap-3 p-3">
                          <span>
                            {PAYMENT[payment.method]}{" "}
                            <span className="text-xs text-muted-foreground tabular-nums">
                              · {format(parseISO(payment.createdAt), "HH:mm")}
                              {payment.fee > 0 && ` · + ${formatCurrencyBRL(payment.fee)} de taxa`}
                            </span>
                          </span>
                          <span
                            className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", ATTEMPT[payment.status].tone)}
                            title={payment.statusDetail ?? undefined}
                          >
                            {ATTEMPT[payment.status].label}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}

              {show.history && show.history.length > 0 && (
                <section aria-labelledby="order-timeline">
                  <h3 id="order-timeline" className="mb-2 text-sm font-semibold">
                    Linha do tempo
                  </h3>
                  <ol className="relative flex flex-col gap-3 border-l pl-4">
                    {show.history.map((entry, index) => (
                      <li key={index} className="relative text-sm">
                        <span className="absolute top-1.5 -left-5.25 size-2.5 rounded-full bg-primary ring-4 ring-background" />
                        <p className="font-medium">{STATUS[entry.toStatus].label}</p>
                        <p className="text-xs text-muted-foreground">
                          {format(parseISO(entry.createdAt), "HH:mm")} ·{" "}
                          {entry.user?.name ?? (show.channel === "online" ? "Cliente / sistema" : "Sistema")}
                        </p>
                      </li>
                    ))}
                  </ol>
                </section>
              )}

              <a
                href={`/pedido/${show.publicToken}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"
              >
                Ver página do cliente <ExternalLink className="size-3.5" />
              </a>
            </div>

            {canOperate && ACTIVE.has(show.status) && (
              <footer className="flex flex-wrap gap-2 border-t p-4">
                {show.status === "ready" && !cancelRequested && (
                  <DeliverOrderButton order={show} storeId={storeId} className="flex-1" />
                )}
                {show.paymentStatus !== "paid" && !partnerOrder && (
                  <Button variant="outline" onClick={() => setReceiving(true)}>
                    <Banknote /> Receber pagamento
                  </Button>
                )}
                {/* Cancelling refunds: managers (the counter drops only unpaid store orders, on the card). */}
                {isManager && (
                  <Button variant="ghost" className="text-destructive" onClick={() => setConfirmCancel(true)}>
                    <Ban /> Cancelar
                  </Button>
                )}
              </footer>
            )}

            <CancelOrderDialog order={show} storeId={storeId} open={confirmCancel} onOpenChange={setConfirmCancel} />
            {/* Mounted while the order turns paid, so it closes smoothly (closed, it fetches nothing). */}
            {canOperate && !partnerOrder && (
              <ReceivePayment order={show} storeId={storeId} open={receiving} onClose={() => setReceiving(false)} />
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** Where the order came from, with its icon; a partner's order names the partner. */
function ChannelLabel({ order }: { order: Order }) {
  const channel = CHANNEL[order.channel];
  return (
    <>
      <channel.icon className="size-3.5" />{" "}
      {order.channel === "partner" ? (order.partner?.name ?? channel.label) : channel.label}
    </>
  );
}
