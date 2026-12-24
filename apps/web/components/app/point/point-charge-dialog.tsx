"use client";

import { useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react-sync";
import { SmartphoneNfc } from "lucide-react";
import { toast } from "sonner";
import type { AnyPointCharge, OrderStatus, PointChargeInput } from "@react-menu/contracts";
import { ResponsiveModal } from "@/components/app/responsive-modal";
import { useLastValue } from "@/hooks/use-last-value";
import { releaseIdempotencyKey, stableIdempotencyKey } from "@/lib/idempotency";
import {
  useCancelPointChargeMutation,
  useChargeOnPointMutation,
  useChargeTogetherOnPointMutation,
  useGetPendingPointChargesQuery,
  useSimulatePointChargeMutation,
  type PointArea,
} from "@/redux/features/point/pointApi";
import { usePointConfig } from "@/components/app/point/use-point-config";
import { formatCurrencyBRL } from "@/utils/string";
import { errorCode, getErrorMessage } from "@/utils/get-error-message";
import {
  ApprovedStep,
  ChooseStep,
  EndedStep,
  WaitingStep,
  type BusyMachine,
  type Choice,
} from "./charge-steps";
import { batchLabel, batchOf, isForOrders, isGoingBack, isUnsent, type ChargeBatch } from "./charge-subject";
import { useFollowPointCharge } from "./use-follow-point-charge";

/**
 * Charges the machine refused to cancel from here (already on its screen):
 * remembered while the page lives, so reopening one from "Na maquininha"
 * doesn't offer the cancel button again.
 */
const onTerminalCharges = new Set<string>();

/** The orders of a charge for several changed since the list was read: it starts again from there. */
const STALE_BATCH = new Set([
  "E_AMOUNT_CHANGED",
  "E_ALREADY_PAID",
  "E_NOT_DELIVERED",
  "E_NOT_PAY_LATER",
  "E_MIXED_CUSTOMERS",
]);

/**
 * Sends a charge with its kept key. When that key's first answer was lost
 * and the charge has ended since (refused, expired), the API gives that one
 * back: nothing is on the machine, so a new one is sent.
 */
async function sendOnce(
  scope: string,
  input: PointChargeInput,
  post: (idempotencyKey: string) => Promise<AnyPointCharge>
) {
  const sendWithKey = async () => {
    const sent = await post(stableIdempotencyKey(scope, input));
    releaseIdempotencyKey(scope);
    return sent;
  };
  const sent = await sendWithKey();
  return sent.status === "rejected" || sent.status === "expired" ? await sendWithKey() : sent;
}

type ChargeOrder = {
  id: string;
  number: number;
  total: number;
  /** As the API left it: `pending_payment` = held from the kitchen until paid. */
  status?: OrderStatus;
};

/** A ticket not sent yet: the order is created only on "Enviar para a maquininha". */
type Prepare = { total: number; create: () => Promise<ChargeOrder> };

interface PointChargeDialogProps {
  storeId: string;
  /** The partner area (ADR 0024): the partner's orders, on the machine lent to them. */
  area?: PointArea;
  /** What to charge: this order, `batch`, `prepare` or `resume` (none: closed). */
  order?: ChargeOrder | null;
  /** Several "pagar depois" orders of a customer, on one charge (ADR 0031). */
  batch?: ChargeBatch | null;
  /** The POS ticket: nothing is created until the charge is sent. */
  prepare?: Prepare | null;
  /** A charge already waiting on the machine: open straight on it. */
  resume?: AnyPointCharge | null;
  onClose: () => void;
  /** After the machine approved it. */
  onPaid?: () => void;
}

/**
 * "Cobrar na maquininha" (ADR 0020): picks how, sends the order's total to
 * the store's Mercado Pago Point machine, and follows it until the customer
 * pays, the card is refused or the charge is cancelled.
 */
export function PointChargeDialog({
  storeId,
  area = "store",
  order: current,
  batch: currentBatch,
  prepare: currentPrepare,
  resume,
  onClose,
  onPaid,
}: PointChargeDialogProps) {
  const open = Boolean(current || currentBatch || currentPrepare || resume);
  const given = useLastValue(current ?? null, () => open);
  const givenBatch = useLastValue(currentBatch ?? null, () => open);
  const prepare = useLastValue(currentPrepare ?? null, () => open);
  const resumed = useLastValue(resume ?? null, () => open);
  // A waiting charge says what it is for.
  const order = resumed ? resumed.order : given;
  const batch = resumed ? (resumed.order ? null : batchOf(resumed)) : givenBatch;
  // From the POS ticket: the order the dialog created (for the title).
  const [created, setCreated] = useState<ChargeOrder | null>(null);
  const titled = order ?? created;
  return (
    <ResponsiveModal
      open={open}
      onOpenChange={(next) => !next && onClose()}
      onOpenChangeComplete={(next) => !next && setCreated(null)}
      title={
        batch ? `Cobrar ${batchLabel(batch)}` : titled ? `Cobrar pedido #${titled.number}` : "Cobrar na maquininha"
      }
      description="Envie o valor para a maquininha do Mercado Pago."
      // A stray tap outside must not lose the charge: only its buttons close it.
      dismissible={false}
      // The flow draws its own top (the amount first); the title stays for screen readers.
      hideHeader
      className="sm:max-w-md"
    >
      {(order || batch || prepare) && (
        <ChargeFlow
          key={order?.id ?? batch?.orders.map(({ id }) => id).join() ?? "new"}
          storeId={storeId}
          area={area}
          given={order}
          batch={batch}
          prepare={order || batch ? null : prepare}
          resume={resumed}
          onCreated={setCreated}
          onClose={onClose}
          onPaid={onPaid}
        />
      )}
    </ResponsiveModal>
  );
}

function ChargeFlow({
  storeId,
  area,
  given,
  batch,
  prepare,
  resume,
  onCreated,
  onClose,
  onPaid,
}: {
  storeId: string;
  area: PointArea;
  onCreated: (order: ChargeOrder) => void;
  given: ChargeOrder | null;
  batch: ChargeBatch | null;
  prepare: Prepare | null;
  resume: AnyPointCharge | null;
  onClose: () => void;
  onPaid?: () => void;
}) {
  // From the POS ticket, the order exists once "Enviar para a maquininha" created it.
  const [created, setCreated] = useState<ChargeOrder | null>(null);
  const order = given ?? created;
  const total = batch?.total ?? order?.total ?? prepare?.total ?? 0;
  const [creating, setCreating] = useState(false);
  const config = usePointConfig(storeId, area);
  const [send, { isLoading: sendingOne }] = useChargeOnPointMutation();
  const [sendTogether, { isLoading: sendingTogether }] = useChargeTogetherOnPointMutation();
  const sending = sendingOne || sendingTogether;
  const [cancel, { isLoading: cancelling }] = useCancelPointChargeMutation();
  const [simulate, { isLoading: simulating }] = useSimulatePointChargeMutation();

  /**
   * Created from the POS ticket and held by the API ("Cozinha só depois do
   * pagamento"): the kitchen sees it once this charge is approved. Read from
   * the order itself, not the setting, so the text matches what happened.
   */
  const held = created?.status === "pending_payment";
  const types = config?.paymentTypes ?? [];
  const choices: Choice[] = types;
  const [choice, setChoice] = useState<Choice | null>(null);
  const picked: Choice = choice ?? choices[0] ?? "credit_card";
  const [installments, setInstallments] = useState(1);
  const [terminalId, setTerminalId] = useState<string | null>(null);
  const terminals = config?.terminals ?? [];
  const terminal = terminalId ?? terminals[0]?.id ?? null;
  const terminalName = terminals.find((candidate) => candidate.id === terminal)?.name;

  const [own, setCharge] = useState<AnyPointCharge | null>(resume);
  const [error, setError] = useState<string | null>(null);
  /**
   * The charge reached the machine, where only the machine can cancel it:
   * the dialog says how and keeps following it until the machine reports it.
   */
  // Re-renders when a charge is found on the machine (the set lives outside React).
  const [, setOnTerminalTick] = useState(0);
  const markOnTerminal = (paymentId: string) => {
    onTerminalCharges.add(paymentId);
    setOnTerminalTick((tick) => tick + 1);
  };
  /** "Continuar depois": where focus goes when the cancel button it was on goes away. */
  const laterRef = useRef<HTMLButtonElement>(null);
  /** The machine is busy with another order's charge. */
  const [busy, setBusy] = useState<BusyMachine | null>(null);

  // Opened on an order whose charge is already on the machine: follow that one.
  const { data: waiting } = useGetPendingPointChargesQuery({ storeId, area });
  const ids = batch ? batch.orders.map(({ id }) => id) : order ? [order.id] : [];
  // One still being sent isn't on the machine yet (it may be this dialog's own, about to fail).
  const waitingHere =
    waiting?.find((candidate) => candidate.statusDetail !== "sending" && isForOrders(candidate, ids)) ?? null;
  const charge = own ?? waitingHere;

  /** Which request this is: kept until it is answered, so sending it again is the same charge. */
  const scopeOf = (orderIds: string[]) => (batch ? `point-batch:${orderIds.toSorted().join()}` : `point:${orderIds[0]}`);
  /** How it ended. The next one is a new charge, even if the answer to the first send was lost. */
  const settle = (ended: AnyPointCharge) => {
    if (ended.status !== "pending" && !isUnsent(ended)) releaseIdempotencyKey(scopeOf(ids));
    setCharge(ended);
  };

  const { restart } = useFollowPointCharge({ storeId, area, charge, onSettled: settle, onPaid });

  const start = async () => {
    setError(null);
    setBusy(null);
    const input = {
      terminalId: terminal ?? undefined,
      paymentType: picked,
      installments: picked === "credit_card" ? installments : undefined,
    };
    if (batch) return await startTogether(batch, input);
    let target = order;
    if (!target) {
      // The ticket becomes an order now: in the kitchen at once, as "Enviar"
      // does, or (held) once the machine approves it.
      setCreating(true);
      try {
        target = await prepare!.create();
        setCreated(target);
        onCreated(target);
      } catch (err) {
        setError(getErrorMessage(err as { data?: { error?: string } }, "Não foi possível criar o pedido."));
        return;
      } finally {
        setCreating(false);
      }
    }
    // A dropped connection resent with the same key never charges twice.
    const scope = scopeOf([target.id]);
    try {
      const { id: orderId } = target;
      const sent = await sendOnce(scope, input, (idempotencyKey) =>
        send({ storeId, area, orderId, input, idempotencyKey }).unwrap()
      );
      restart();
      setCharge(sent);
    } catch (err) {
      refused(err);
    }
  };

  /** Not sent: why, and the order whose charge has the machine (to free it), when it is one. */
  const refused = (err: unknown) => {
    const details = (err as { data?: { details?: BusyMachine } }).data?.details;
    if (errorCode(err) === "E_TERMINAL_BUSY" && details) setBusy(details);
    setError(getErrorMessage(err as { data?: { error?: string } }, "Não foi possível enviar para a maquininha."));
  };

  const startTogether = async (together: ChargeBatch, how: PointChargeInput) => {
    // Always in the same order: opened from the list or from the bar, a retry is the same request.
    const orderIds = ids.toSorted();
    const input = { ...how, orderIds, amount: together.total };
    const scope = scopeOf(orderIds);
    try {
      const sent = await sendOnce(scope, input, (idempotencyKey) =>
        sendTogether({ storeId, input, idempotencyKey }).unwrap()
      );
      restart();
      setCharge(sent);
    } catch (err) {
      const code = errorCode(err);
      if (typeof code === "string" && STALE_BATCH.has(code)) {
        toast.error(getErrorMessage(err as { data?: { error?: string } }, "Os pedidos mudaram. Confira e tente de novo."));
        onClose();
        return;
      }
      refused(err);
    }
  };

  /** Frees the machine: cancels the other order's charge (only while it isn't on its screen). */
  const freeMachine = async () => {
    if (!busy) return;
    try {
      await cancel({ storeId, area, orderId: busy.orderId, paymentId: busy.paymentId }).unwrap();
      setBusy(null);
      setError(null);
    } catch (err) {
      // Usually why the machine is busy: the other charge is on its screen.
      if (errorCode(err) === "E_CANCEL_ON_TERMINAL") {
        markOnTerminal(busy.paymentId);
        setError(
          `A cobrança do pedido #${busy.orderNumber} já está na ${terminalName ?? "maquininha"}: cancele por lá (segure o botão vermelho e confirme) e tente de novo.`
        );
        return;
      }
      setError(getErrorMessage(err as { data?: { error?: string } }, "Não foi possível cancelar aquela cobrança."));
    }
  };

  const stop = async () => {
    if (!charge) return;
    setError(null);
    try {
      settle(await cancel({ storeId, area, orderId: charge.order?.id ?? null, paymentId: charge.id }).unwrap());
    } catch (err) {
      if (errorCode(err) === "E_CANCEL_ON_TERMINAL") {
        markOnTerminal(charge.id);
        requestAnimationFrame(() => laterRef.current?.focus());
        return;
      }
      setError(getErrorMessage(err as { data?: { error?: string } }, "Não foi possível cancelar a cobrança."));
    }
  };

  const answer = async (approve: boolean) => {
    if (!charge) return;
    settle(await simulate({ storeId, area, orderId: charge.order?.id ?? null, paymentId: charge.id, approve }).unwrap());
  };

  const step = !charge ? "choose" : charge.status;
  const machine = charge?.terminalName ?? terminalName ?? "maquininha";
  const perInstallment = picked === "credit_card" && installments > 1 ? total / installments : null;

  return (
    <div className="flex flex-col">
      {/* The amount first: it is what the counter checks against the machine. */}
      <header className="flex flex-col items-center gap-2 px-4 pt-6 pb-5 text-center">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">
          <SmartphoneNfc className="size-3.5" />
          {batch ? `${batch.orders.length} pedidos` : order ? `Pedido #${order.number}` : "Novo pedido"}
          <span aria-hidden>·</span>
          {machine}
        </span>
        <p className="text-4xl font-black tracking-tight tabular-nums">{formatCurrencyBRL(total)}</p>
        {batch && (
          <p className="line-clamp-2 text-sm text-balance text-muted-foreground">
            {batch.customerName} · {batch.orders.map(({ number }) => `#${number}`).join(", ")}
          </p>
        )}
        {step === "choose" && perInstallment && (
          <p className="text-sm text-muted-foreground">
            em {installments}x de {formatCurrencyBRL(perInstallment)}
          </p>
        )}
      </header>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={step}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.18 }}
          className="flex flex-col"
        >
          {!charge ? (
            <ChooseStep
              choices={choices}
              picked={picked}
              onPick={setChoice}
              maxInstallments={config?.maxInstallments ?? 1}
              installments={installments}
              onInstallments={setInstallments}
              total={total}
              terminals={terminals}
              terminal={terminal}
              onTerminal={setTerminalId}
              machine={machine}
              error={error}
              busy={busy}
              busyOnTerminal={Boolean(busy && onTerminalCharges.has(busy.paymentId))}
              cancelling={cancelling}
              onFreeMachine={freeMachine}
              sending={sending || creating}
              onStart={start}
              closeLabel={order || batch ? "Cobrar depois" : "Voltar ao ticket"}
              onClose={onClose}
            />
          ) : charge.status === "pending" ? (
            <WaitingStep
              charge={charge}
              machine={machine}
              held={held}
              simulating={simulating}
              onAnswer={answer}
              onTerminal={onTerminalCharges.has(charge.id)}
              error={error}
              cancelling={cancelling}
              onStop={stop}
              laterRef={laterRef}
              onClose={onClose}
            />
          ) : charge.status === "approved" && !isGoingBack(charge) ? (
            <ApprovedStep charge={charge} machine={machine} held={held} onClose={onClose} />
          ) : (
            <EndedStep charge={charge} held={held} onRetry={() => setCharge(null)} onClose={onClose} />
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
