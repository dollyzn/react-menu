"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { CounterPaymentMethod, ManualDiscountInput, Order } from "@react-menu/contracts";
import type { UnpaidConfirm } from "@/components/app/payments/send-unpaid-dialog";
import { paidWith } from "@/components/app/payments/counter-methods";
import { linesInput, POS_TOAST, type TicketLine } from "@/components/app/pos/ticket-lines";
import { useAfterDrawers } from "@/hooks/use-back-to-close";
import { useLastValue } from "@/hooks/use-last-value";
import { releaseIdempotencyKey, stableIdempotencyKey } from "@/lib/idempotency";
import {
  useAddOrderItemsMutation,
  useCreatePosOrderMutation,
  useMarkPayLaterMutation,
} from "@/redux/features/order/orderApi";
import { errorCode, getErrorMessage, isConnectionError } from "@/utils/get-error-message";

/** What the dialog of the card machine needs to create the order when the charge is sent. */
export type ChargingTicket = {
  total: number;
  create: () => Promise<{ id: string; number: number; total: number; status: Order["status"] }>;
};

/**
 * Sending the POS ticket: as a new order (paid at the counter, to receive
 * later, "pagar depois" or on the card machine) or into an order still in
 * the queue (`addTo`). Re-sending after a dropped connection never creates
 * a second order nor adds the items twice (stable Idempotency-Keys). It also
 * keeps the confirmation dialogs' state, so they don't change while closing.
 */
export function usePosSend({
  storeId,
  ticket,
  addTo,
  blocked,
  leaveAdding,
  startNew,
  refetchTodays,
  refetchMenu,
  closeTicket,
}: {
  storeId: string;
  ticket: {
    lines: TicketLine[];
    customerName: string;
    customerPhone: string;
    /** What the order costs: with the coupon and the discount for a new order, the items when adding. */
    total: number;
    count: number;
    /** A new order's coupon, discount and surcharge by hand (the API prices them again). */
    couponCode: string | null;
    discount: ManualDiscountInput | null;
    surcharge: ManualDiscountInput | null;
    /** Lines and customer gone (the ticket went as a new order). */
    emptyTicket: () => void;
    /** Only the lines gone (they went into an order; the customer fields stay as they were). */
    clearLines: () => void;
  };
  /** The order the ticket adds to (`?pedido=`, still in the queue). */
  addTo: Order | null;
  /** Opened to add, but the order can't take it: nothing is sent. */
  blocked: boolean;
  leaveAdding: () => void;
  /** Leaves "adding": the ticket stays, as a new order to the same customer. */
  startNew: (order: Order | null) => void;
  refetchTodays: () => unknown;
  /** The menu again: prices changed (a promotion started or ended). */
  refetchMenu: () => unknown;
  /** On phones the ticket is a drawer: it closes once the ticket went. */
  closeTicket: () => void;
}) {
  const router = useRouter();
  const afterDrawers = useAfterDrawers();
  const { lines, customerName, customerPhone, total, count, emptyTicket, clearLines, couponCode, discount, surcharge } =
    ticket;
  /**
   * The items went into the order and the board is on its way. An item picked
   * until it comes is for someone else: the POS stays, on a new order.
   */
  const goingToBoard = useRef(false);
  useEffect(() => {
    if (!goingToBoard.current || lines.length === 0) return;
    goingToBoard.current = false;
    leaveAdding();
  });
  const [createOrder, { isLoading: creating }] = useCreatePosOrderMutation();
  const [addItems, { isLoading: adding }] = useAddOrderItemsMutation();
  const [markPayLater] = useMarkPayLaterMutation();
  const sending = creating || adding;

  /** Adding to an order: the ticket plus whatever the order still owed (paid now, it all goes). */
  const toCollect = (order: Order) => Math.round((total + order.amountDue) * 100) / 100;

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

  /**
   * "Enviar e receber depois": confirmed like the other methods, choosing
   * when the customer pays: at pickup, or another day ("Pagar depois",
   * fiado, which asks who to charge).
   */
  const [sendingUnpaid, setSendingUnpaid] = useState(false);
  const [unpaidError, setUnpaidError] = useState<string | null>(null);
  const unpaidTotal = useLastValue(total, () => sendingUnpaid);
  const unpaidCount = useLastValue(count, () => sendingUnpaid);

  /**
   * "Enviar e cobrar na maquininha": the dialog opens on the ticket as it
   * is; the order is created only when the charge is sent, so closing the
   * dialog before that leaves the ticket untouched.
   */
  const [chargingTicket, setChargingTicket] = useState<ChargingTicket | null>(null);

  /**
   * The ticket becomes an order (it goes to the kitchen) and the ticket
   * empties. Re-sending after a dropped connection never creates a second.
   */
  const createFromTicket = async (
    counterMethod?: CounterPaymentMethod,
    {
      payOnMachine = false,
      payLater = false,
      courtesy = false,
      who,
    }: { payOnMachine?: boolean; payLater?: boolean; courtesy?: boolean; who?: { name: string; phone: string } } = {}
  ) => {
    const input = {
      // "Pagar depois" asks who to charge in its dialog.
      customer: who ?? { name: customerName.trim() || "Balcão", phone: customerPhone || undefined },
      // Paid as it was sent (cash, Pix, credit, debit); left out: received later.
      // `amount` is the total the cashier showed and took: the API refuses
      // another (409 E_AMOUNT_CHANGED: a promotion ended, a coupon changed).
      ...(counterMethod ? { counterMethod, amount: total } : {}),
      // A courtesy goes only while it is still free.
      ...(courtesy ? { amount: 0 } : {}),
      ...(couponCode ? { couponCode } : {}),
      ...(discount ? { discount } : {}),
      ...(surcharge ? { surcharge } : {}),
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
    emptyTicket();
    closeTicket();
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
    clearLines();
    closeTicket();
    return updated;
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
    emptyTicket();
    closeTicket();
    setPaying(null);
    setSendingUnpaid(false);
  };

  /**
   * A send that failed, told the same way for a new order and for items
   * added to one. Resent after a lost response with another method: the
   * first send went through (same ticket, same key), so it says so.
   */
  const sendFailed = (error: unknown, { scope, adding }: { scope: string; adding: boolean }) => {
    if (errorCode(error) === "E_AMOUNT_CHANGED" && !adding) {
      // The ticket takes today's prices from the menu read again.
      void refetchMenu();
      toast.error(getErrorMessage(error, "O total mudou."), {
        ...POS_TOAST,
        description: "Os preços ou o desconto mudaram: a comanda foi atualizada, confira e envie de novo.",
      });
      return;
    }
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
      goingToBoard.current = true;
      // On phones the ticket and the payment are drawers, still closing here.
      afterDrawers(() => {
        if (goingToBoard.current) router.push(`/app/stores/${storeId}/orders`);
      });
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

  /** A new order with nothing to pay (a courtesy): it goes paid, straight to the kitchen. */
  const sendFree = async () => {
    if (blocked || addTo) return;
    try {
      const order = await createFromTicket(undefined, { courtesy: true });
      toast.success(`Pedido #${order.number} enviado · cortesia`, POS_TOAST);
    } catch (error) {
      sendFailed(error, { scope: `pos:${storeId}`, adding: false });
    }
  };

  /** The ticket's send buttons. Unpaid: adding to an order goes at once; a new order asks when it is paid. */
  const onSend = (method?: CounterPaymentMethod) => {
    if (method) return setPaying(method);
    if (addTo) return void send();
    setUnpaidError(null);
    setSendingUnpaid(true);
  };

  return {
    sending,
    send,
    sendFree,
    onSend,
    sendAndCharge,
    paying: { open: paying !== null, close: () => setPaying(null), method: payingShown, total: payingTotal, owed: payingOwed, count: payingCount },
    unpaid: {
      open: sendingUnpaid,
      close: () => setSendingUnpaid(false),
      error: unpaidError,
      total: unpaidTotal,
      count: unpaidCount,
      confirm: sendUnpaid,
    },
    chargingTicket,
    closeChargingTicket: () => setChargingTicket(null),
  };
}
