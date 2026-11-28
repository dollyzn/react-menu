"use client";

import { useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { ReceiptText } from "lucide-react";
import type { CounterPaymentMethod, Order, PointCharge, PublicMenuItem } from "@react-menu/contracts";
import { ReceivePaymentDialog } from "@/components/app/payments/receive-payment-dialog";
import { SendUnpaidDialog, type UnpaidConfirm } from "@/components/app/payments/send-unpaid-dialog";
import { paidWith } from "@/components/app/payments/counter-methods";
import { ItemCustomizer } from "@/app/(menu)/_components/item-detail";
import { AnimatedPrice } from "@/components/app/animated-price";
import { ResponsiveModal } from "@/components/app/responsive-modal";
import { SearchInput } from "@/components/app/search-input";
import { Button } from "@/components/ui/button";
import { useGetPublicMenuQuery } from "@/redux/features/public/publicApi";
import {
  useAddOrderItemsMutation,
  useCreatePosOrderMutation,
  useGetOrdersQuery,
  useMarkPayLaterMutation,
} from "@/redux/features/order/orderApi";
import { useGetStoreByIdQuery } from "@/redux/features/store/storeApi";
import { formatCurrencyBRL, formatPhoneBR, normalizeSearch } from "@/utils/string";
import { errorCode, getErrorMessage, isConnectionError } from "@/utils/get-error-message";
import { releaseIdempotencyKey, stableIdempotencyKey } from "@/lib/idempotency";
import { useLastValue } from "@/hooks/use-last-value";
import { PointChargeDialog } from "@/components/app/point/point-charge-dialog";
import { PendingChargesBar } from "@/components/app/point/pending-charges-bar";
import { CATEGORY_ACCENTS } from "@/components/app/pos/product-card";
import { useGetPointConfigQuery } from "@/redux/features/point/pointApi";
import { CategoryFilter } from "./components/category-filter";
import { ProductGrid } from "./components/product-grid";
import { Ticket } from "./components/ticket";
import { lineTotal, linesInput, POS_TOAST, type TicketLine } from "./components/ticket-lines";
import { usePosTicket } from "./components/use-pos-ticket";

/** Point of sale: staff build an order fast and send it to the kitchen. */
export default function PosPage() {
  const { store: storeId } = useParams<{ store: string }>();
  const { data: store } = useGetStoreByIdQuery(storeId);
  const { data: menu, isLoading } = useGetPublicMenuQuery(
    { slug: store?.slug, preview: true },
    { skip: !store }
  );
  const [createOrder, { isLoading: creating }] = useCreatePosOrderMutation();
  const [addItems, { isLoading: adding }] = useAddOrderItemsMutation();
  const sending = creating || adding;

  /**
   * "Adicionar itens" on the orders board opens the POS on an order still in
   * the queue (`?pedido=`): the ticket then adds to it instead of creating
   * one. It comes from today's board (attendants have no order detail).
   */
  const router = useRouter();
  const addingTo = useSearchParams().get("pedido");
  const { data: todays, refetch: refetchTodays } = useGetOrdersQuery({ storeId }, { skip: !addingTo });
  const target = addingTo ? (todays?.find((order) => order.id === addingTo) ?? null) : null;
  const addTo = target?.status === "received" ? target : null;
  // Opened to add, but the order isn't loaded yet, is gone or the kitchen
  // started it: nothing is sent, so a quick tap never becomes a separate order.
  const blocked = Boolean(addingTo) && !addTo;
  const leaveAdding = () => router.replace(`/app/stores/${storeId}/pos`);

  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState<number | "all">("all");
  /**
   * The customizer: an item to add, or a ticket line to change (its choices,
   * notes or quantity; "Salvar" replaces it). Each opening is a new `session`,
   * so it starts from the line as it is, never from a draft left closing.
   */
  const [picking, setPicking] = useState<{ item: PublicMenuItem; line?: TicketLine; session: number } | null>(null);
  // The customizer stays on screen while its dialog animates closed.
  const pickingShown = useLastValue(picking);
  const sessions = useRef(0);
  const openCustomizer = (item: PublicMenuItem, line?: TicketLine) =>
    setPicking({ item, line, session: ++sessions.current });
  const {
    lines,
    setLines,
    customerName,
    setCustomerName,
    customerPhone,
    setCustomerPhone,
    itemsById,
    inTicket,
    leftFor,
    unitsElsewhere,
    total,
    count,
    addToTicket,
    saveLine,
    changeQuantity,
  } = usePosTicket({ storeId, menu, addingTo });
  const [ticketOpen, setTicketOpen] = useState(false);
  // Mercado Pago Point: a machine on lets the ticket be charged right after it is sent.
  const { data: point } = useGetPointConfigQuery(storeId);
  const canCharge = Boolean(point?.available && point.terminals.length > 0);
  const [charging, setCharging] = useState<{ id: string; number: number; total: number } | null>(null);
  /** A charge already on the machine, opened from the "Na maquininha" bar. */
  const [resuming, setResuming] = useState<PointCharge | null>(null);

  const categories = menu?.categories ?? [];
  const totalItems = categories.reduce((sum, category) => sum + category.items.length, 0);

  // Grouped by category, so "Tudo" reads as sections instead of one long grid.
  const groups = useMemo(() => {
    const term = normalizeSearch(query);
    return (menu?.categories ?? [])
      .map((category, index) => ({
        id: category.id,
        name: category.name,
        accent: CATEGORY_ACCENTS[index % CATEGORY_ACCENTS.length],
        items: category.items.filter(
          (item) => !term || normalizeSearch(`${item.name} ${item.description ?? ""}`).includes(term)
        ),
      }))
      .filter((group) => (categoryId === "all" || group.id === categoryId) && group.items.length > 0);
  }, [menu, query, categoryId]);
  const items = groups.flatMap((group) => group.items);

  // Kept while the dialog closes: saving changes the ticket, the dialog shouldn't.
  const chosenElsewhere = useLastValue(
    picking ? unitsElsewhere(picking.item.id, picking.line?.key) : 0,
    () => picking !== null
  );

  /** Adding to an order: the ticket plus whatever the order still owed (paid now, it all goes). */
  const toCollect = (order: Order) => Math.round((total + order.amountDue) * 100) / 100;

  const quickAdd = (item: PublicMenuItem) => {
    if (item.addons.length > 0 || item.optionGroups.length > 0) return openCustomizer(item);
    addToTicket({
      itemId: item.id,
      name: item.name,
      photoUrl: item.photoUrl,
      unitPrice: item.price,
      addons: [],
      notes: "",
      quantity: 1,
    });
  };

  /** Opens a ticket line in the customizer, with its picks; "Salvar" replaces it in place. */
  const editLine = (key: string) => {
    const line = lines.find((candidate) => candidate.key === key);
    if (!line) return;
    const item = itemsById.get(line.itemId);
    if (!item) {
      toast.info(`${line.name} saiu do cardápio: remova a linha e escolha outro item.`, POS_TOAST);
      return;
    }
    openCustomizer(item, line);
  };

  const clearTicket = () => {
    const previous = lines;
    setLines([]);
    // On phones the ticket is a drawer: an empty one has nothing left to do.
    setTicketOpen(false);
    toast("Comanda limpa", { ...POS_TOAST, action: { label: "Desfazer", onClick: () => setLines(previous) } });
  };

  // Enter in the search adds the product when only one matches.
  const addSingleResult = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || items.length !== 1 || !items[0].isAvailable || leftFor(items[0].id) === 0) return;
    event.preventDefault();
    quickAdd(items[0]);
    setQuery("");
  };

  /**
   * The ticket becomes an order (it goes to the kitchen) and the ticket
   * empties. Re-sending after a dropped connection never creates a second.
   */
  const createFromTicket = async (
    counterMethod?: CounterPaymentMethod,
    {
      payOnMachine = false,
      payLater = false,
      who,
    }: { payOnMachine?: boolean; payLater?: boolean; who?: { name: string; phone: string } } = {}
  ) => {
    const input = {
      // "Pagar depois" asks who to charge in its dialog.
      customer: who ?? { name: customerName.trim() || "Balcão", phone: customerPhone || undefined },
      // Paid as it was sent (cash, Pix, credit, debit); left out: received later.
      ...(counterMethod ? { counterMethod } : {}),
      // Charged on the card machine next: the store may hold it from the kitchen until approved.
      ...(payOnMachine ? { payOnMachine } : {}),
      // "Pagar depois" (fiado): handed over unpaid, settled another day.
      ...(payLater ? { payLater } : {}),
      lines: linesInput(lines),
    };
    const keyScope = `pos:${storeId}`;
    const order = await createOrder({
      storeId,
      input,
      // The key follows the ticket, not how it was paid: resending after a lost
      // response with another method (or "receber depois") finds the same order.
      // The phone stays out: "Pagar depois" asks it after an attempt that may have gone.
      idempotencyKey: stableIdempotencyKey(keyScope, { customer: { name: input.customer.name }, lines: input.lines }),
    }).unwrap();
    releaseIdempotencyKey(keyScope);
    setLines([]);
    setCustomerName("");
    setCustomerPhone("");
    setTicketOpen(false);
    return order;
  };

  /**
   * The ticket goes into the order being added to; the ticket empties. Paid
   * now, it takes all that is due (`amount`, checked by the API: someone
   * else may have changed it meanwhile).
   */
  const addFromTicket = async (order: Order, counterMethod?: CounterPaymentMethod, amount?: number) => {
    const input = { lines: linesInput(lines), ...(counterMethod ? { counterMethod, amount } : {}) };
    const keyScope = `pos-add:${order.id}`;
    const updated = await addItems({
      storeId,
      orderId: order.id,
      input,
      // Like a new order: resending the same ticket never adds it twice.
      idempotencyKey: stableIdempotencyKey(keyScope, { lines: input.lines }),
    }).unwrap();
    releaseIdempotencyKey(keyScope);
    setLines([]);
    setTicketOpen(false);
    return updated;
  };

  /** Leaves "adding": the ticket stays, as a new order to the same customer. */
  const startNew = (order: Order | null) => {
    if (order) {
      setCustomerName(order.customerName);
      setCustomerPhone(order.customerPhone ? formatPhoneBR(order.customerPhone.replace(/^55/, "")) : "");
    }
    leaveAdding();
  };

  /**
   * The kitchen started the order while the items were picked: they can't
   * join it anymore. The ticket stays, for a new order to the same customer.
   */
  const addRefused = (error: unknown, order: Order) => {
    if (errorCode(error) !== "E_ORDER_STARTED" && errorCode(error) !== "E_ORDER_OVER") return false;
    setPaying(null);
    toast.error(`O pedido #${order.number} já entrou em preparo.`, {
      ...POS_TOAST,
      description: "Lance o que faltou como um pedido novo.",
      action: { label: "Pedido novo", onClick: () => startNew(order) },
    });
    return true;
  };

  /** Empties the ticket after it went (or turned out to have gone already). */
  const resetTicket = () => {
    setLines([]);
    setCustomerName("");
    setCustomerPhone("");
    setTicketOpen(false);
    setPaying(null);
    setSendingUnpaid(false);
  };

  /**
   * A send that failed, told the same way for a new order and for items
   * added to one. Resent after a lost response with another method: the
   * first send went through (same ticket, same key), so it says so.
   */
  const sendFailed = (error: unknown, { scope, adding }: { scope: string; adding: boolean }) => {
    if (errorCode(error) === "E_IDEMPOTENCY_KEY_REUSED") {
      releaseIdempotencyKey(scope);
      resetTicket();
      toast.warning(
        adding
          ? "Estes itens já tinham sido adicionados. Confira o pagamento no quadro de pedidos."
          : "Este pedido já tinha sido enviado. Confira a forma de pagamento no quadro de pedidos.",
        POS_TOAST
      );
      return;
    }
    toast.error(
      isConnectionError(error)
        ? `Sem confirmação do servidor. Envie de novo: ${adding ? "os itens não serão duplicados" : "o pedido não será duplicado"}.`
        : getErrorMessage(
            error as { data?: { error?: string } },
            adding ? "Não foi possível adicionar os itens." : "Não foi possível criar o pedido."
          ),
      POS_TOAST
    );
  };

  const sendAdding = async (order: Order, counterMethod?: CounterPaymentMethod) => {
    try {
      // Paid now: what the cashier was shown (the ticket plus anything already due).
      await addFromTicket(order, counterMethod, counterMethod ? toCollect(order) : undefined);
      setPaying(null);
      toast.success(
        `Adicionado ao pedido #${order.number} · ${counterMethod ? `pago ${paidWith(counterMethod)}` : "receber depois"}`,
        POS_TOAST
      );
      router.push(`/app/stores/${storeId}/orders`);
    } catch (error) {
      if (addRefused(error, order)) return;
      // Someone else changed what is due: the dialog shows the new amount.
      if (errorCode(error) === "E_AMOUNT_CHANGED") void refetchTodays();
      sendFailed(error, { scope: `pos-add:${order.id}`, adding: true });
    }
  };

  const send = async (counterMethod?: CounterPaymentMethod) => {
    if (blocked) return;
    if (addTo) return sendAdding(addTo, counterMethod);
    try {
      const order = await createFromTicket(counterMethod);
      setPaying(null);
      setSendingUnpaid(false);
      toast.success(
        `Pedido #${order.number} enviado · ${counterMethod ? `pago ${paidWith(counterMethod)}` : "receber depois"}`,
        POS_TOAST
      );
    } catch (error) {
      sendFailed(error, { scope: `pos:${storeId}`, adding: false });
    }
  };

  /**
   * "Enviar e receber depois": confirmed like the other methods, choosing
   * when the customer pays: at pickup, or another day ("Pagar depois",
   * fiado, which asks who to charge).
   */
  const [sendingUnpaid, setSendingUnpaid] = useState(false);
  const [unpaidError, setUnpaidError] = useState<string | null>(null);
  const unpaidTotal = useLastValue(total, () => sendingUnpaid);
  const unpaidCount = useLastValue(count, () => sendingUnpaid);
  const [markPayLater] = useMarkPayLaterMutation();
  const sendUnpaid = async (confirm: UnpaidConfirm) => {
    setUnpaidError(null);
    if (blocked) {
      setUnpaidError("Este pedido não pode ser enviado agora.");
      return;
    }
    // At pickup: as before the dialog, it goes from the ticket (the button spins).
    if (confirm.kind === "pickup") {
      setSendingUnpaid(false);
      return send();
    }
    const who = { name: confirm.name, phone: confirm.phone };
    try {
      let order = await createFromTicket(undefined, { payLater: true, who });
      // The same ticket sent before another way (its answer lost): the API
      // gave that order back, so it becomes "pagar depois" now.
      if (!order.payLaterAt) order = await markPayLater({ storeId, orderId: order.id, ...who }).unwrap();
      setSendingUnpaid(false);
      toast.success(`Pedido #${order.number} enviado · pagar depois`, POS_TOAST);
    } catch (error) {
      if (errorCode(error) === "E_IDEMPOTENCY_KEY_REUSED" || isConnectionError(error)) {
        setSendingUnpaid(false);
        sendFailed(error, { scope: `pos:${storeId}`, adding: false });
        return;
      }
      setUnpaidError(getErrorMessage(error as { data?: { error?: string } }, "Não foi possível enviar o pedido."));
    }
  };

  /**
   * "Enviar e cobrar na maquininha": the dialog opens on the ticket as it
   * is; the order is created only when the charge is sent, so closing the
   * dialog before that leaves the ticket untouched.
   */
  const [chargingTicket, setChargingTicket] = useState<{
    total: number;
    create: () => Promise<{ id: string; number: number; total: number; status: Order["status"] }>;
  } | null>(null);
  /**
   * "Enviar pago em": the method can't be changed once the order goes, so a
   * tap opens the confirmation with it chosen (and, in cash, the change).
   */
  const [paying, setPaying] = useState<CounterPaymentMethod | null>(null);
  const payingShown = useLastValue(paying);
  // Sending empties the ticket: the dialog keeps its amount while it closes.
  const payingTotal = useLastValue(addTo ? toCollect(addTo) : total, () => paying !== null);
  const payingOwed = useLastValue(addTo?.amountDue ?? 0, () => paying !== null);
  const payingCount = useLastValue(count, () => paying !== null);

  const sendAndCharge = () =>
    setChargingTicket({
      // Adding: the machine charges all that is due, shown before it is sent.
      total: addTo ? toCollect(addTo) : total,
      create: async () => {
        if (addTo) {
          // Added only when the charge is sent; the machine charges what is due.
          try {
            const order = await addFromTicket(addTo);
            // The ticket went into the order: the next customer starts a new one.
            leaveAdding();
            return { id: order.id, number: order.number, total: order.amountDue, status: order.status };
          } catch (error) {
            if (addRefused(error, addTo)) setChargingTicket(null);
            throw error;
          }
        }
        const order = await createFromTicket(undefined, { payOnMachine: true });
        // The status says whether the store held it from the kitchen until paid.
        return { id: order.id, number: order.number, total: order.total, status: order.status };
      },
    });

  // The drawer keeps showing the ticket while it slides down after "Limpar"
  // or "Enviar" (both empty it at once).
  const drawerLines = useLastValue(lines, () => ticketOpen);
  const drawerCustomerName = useLastValue(customerName, () => ticketOpen);
  const drawerCustomerPhone = useLastValue(customerPhone, () => ticketOpen);

  const ticketProps = {
    storeId,
    lines,
    count,
    total,
    customerName,
    customerPhone,
    onCustomerName: setCustomerName,
    onCustomerPhone: setCustomerPhone,
    onQuantity: changeQuantity,
    onEdit: editLine,
    canIncrease: (itemId: string) => leftFor(itemId) !== 0,
    onClear: clearTicket,
    // Unpaid: adding to an order goes at once; a new order asks when it is paid.
    onSend: (method?: CounterPaymentMethod) => {
      if (method) return setPaying(method);
      if (addTo) return void send();
      setUnpaidError(null);
      setSendingUnpaid(true);
    },
    onSendAndCharge: canCharge ? sendAndCharge : undefined,
    // The store sends a machine order to the kitchen only once it is approved.
    chargeFirst: Boolean(point?.kitchenAfterPayment) && !addTo,
    sending,
    blocked,
    addingTo: addTo,
    onLeaveAdding: leaveAdding,
  };

  return (
    <div className="grid min-h-[calc(100svh-3rem)] grid-cols-1 lg:h-[calc(100svh-3rem)] lg:grid-cols-[1fr_400px] lg:overflow-hidden">
      <section aria-label="Produtos" className="flex min-w-0 min-h-0 flex-col lg:overflow-y-auto">
        <div className="sticky top-12 z-10 flex flex-col gap-2 border-b bg-background/90 p-4 pb-3 backdrop-blur-md lg:top-0">
          {blocked && (
            <div role="status" className="flex items-center gap-3 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
              <span className="flex-1">
                {!todays
                  ? "Carregando o pedido…"
                  : target
                    ? `O pedido #${target.number} já entrou em preparo: não dá mais para adicionar.`
                    : "Este pedido não está mais no quadro de hoje."}
              </span>
              {todays && (
                <Button variant="outline" size="sm" onClick={() => startNew(target)}>
                  Lançar como pedido novo
                </Button>
              )}
            </div>
          )}
          <PendingChargesBar
            storeId={storeId}
            onOpen={(charge) => {
              setResuming(charge);
              setCharging(charge.order);
            }}
          />
          <SearchInput
            value={query}
            onValueChange={setQuery}
            onKeyDown={addSingleResult}
            placeholder="Buscar produto"
            aria-label="Buscar produto"
            className="h-10 rounded-xl"
          />
          <CategoryFilter
            categories={categories}
            totalItems={totalItems}
            value={categoryId}
            onChange={setCategoryId}
          />
        </div>

        <div className="flex-1 p-4 pb-28 lg:pb-4">
          <ProductGrid
            loading={isLoading || !menu}
            groups={groups}
            query={query}
            showHeadings={categoryId === "all" || Boolean(query)}
            quantityOf={(itemId) => inTicket.get(itemId) ?? 0}
            leftFor={leftFor}
            onAdd={quickAdd}
            onClearQuery={() => setQuery("")}
          />
        </div>
      </section>

      <aside className="hidden min-h-0 border-l bg-card lg:flex lg:flex-col" aria-label="Comanda">
        <Ticket {...ticketProps} />
      </aside>

      <AnimatePresence>
        {count > 0 && (
          <motion.div
            initial={{ y: 96 }}
            animate={{ y: 0 }}
            exit={{ y: 96 }}
            className="fixed inset-x-0 bottom-0 z-40 p-3 lg:hidden"
          >
            <Button size="lg" className="h-14 w-full justify-between rounded-2xl text-base shadow-xl" onClick={() => setTicketOpen(true)}>
              <span className="flex items-center gap-2">
                <ReceiptText className="size-5" /> Comanda ({count})
              </span>
              <AnimatedPrice value={total} className="font-semibold" />
            </Button>
          </motion.div>
        )}
      </AnimatePresence>

      <ResponsiveModal open={ticketOpen} onOpenChange={setTicketOpen} title="Comanda" hideHeader>
        <Ticket
          {...ticketProps}
          lines={drawerLines}
          count={drawerLines.reduce((sum, line) => sum + line.quantity, 0)}
          total={drawerLines.reduce((sum, line) => sum + lineTotal(line), 0)}
          customerName={drawerCustomerName}
          customerPhone={drawerCustomerPhone}
          inModal
        />
      </ResponsiveModal>

      <ResponsiveModal
        open={Boolean(picking)}
        onOpenChange={(open) => !open && setPicking(null)}
        title={pickingShown?.item.name ?? ""}
        hideHeader
        className="sm:max-w-md"
      >
        {pickingShown && (
          <ItemCustomizer
            key={pickingShown.session}
            item={pickingShown.item}
            ctaLabel={pickingShown.line ? "Salvar" : "Adicionar"}
            initial={pickingShown.line}
            alreadyChosen={chosenElsewhere}
            onAdd={(line) => {
              if (pickingShown.line) saveLine(pickingShown.line.key, line);
              else addToTicket(line);
              setPicking(null);
            }}
          />
        )}
      </ResponsiveModal>

      <SendUnpaidDialog
        storeId={storeId}
        open={sendingUnpaid}
        onClose={() => setSendingUnpaid(false)}
        badge={`Novo pedido · ${unpaidCount} ${unpaidCount === 1 ? "item" : "itens"}`}
        total={unpaidTotal}
        name={customerName}
        phone={customerPhone || null}
        busy={sending}
        error={unpaidError}
        onConfirm={(confirm) => void sendUnpaid(confirm)}
      />

      <ReceivePaymentDialog
        open={paying !== null}
        onClose={() => setPaying(null)}
        title={addTo ? `Adicionar ao pedido #${addTo.number}` : "Enviar o pedido pago"}
        badge={`${addTo ? `Pedido #${addTo.number} · ${addTo.customerName}` : "Novo pedido"} · ${payingCount} ${payingCount === 1 ? "item" : "itens"}${payingOwed > 0 ? ` · inclui ${formatCurrencyBRL(payingOwed)} que faltava` : ""}`}
        total={payingTotal}
        verb={addTo ? "Adicionar" : "Enviar"}
        canCharge={false}
        initial={payingShown}
        busy={sending}
        error={null}
        onConfirm={(choice) => choice !== "machine" && void send(choice)}
      />

      <PointChargeDialog
        storeId={storeId}
        order={charging}
        prepare={charging ? null : chargingTicket}
        resume={resuming}
        onClose={() => {
          setCharging(null);
          setChargingTicket(null);
          setResuming(null);
        }}
      />
    </div>
  );
}
