"use client";

import { useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react-sync";
import { SmartphoneNfc } from "lucide-react";
import type { OrderStatus, PointCharge } from "@react-menu/contracts";
import { ResponsiveModal } from "@/components/app/responsive-modal";
import { useLastValue } from "@/hooks/use-last-value";
import { releaseIdempotencyKey, stableIdempotencyKey } from "@/lib/idempotency";
import {
  useCancelPointChargeMutation,
  useChargeOnPointMutation,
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
import { useFollowPointCharge } from "./use-follow-point-charge";

/**
 * Charges the machine refused to cancel from here (already on its screen):
 * remembered while the page lives, so reopening one from "Na maquininha"
 * doesn't offer the cancel button again.
 */
const onTerminalCharges = new Set<string>();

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
  /** The order to charge (null and no `prepare`: closed). */
  order: ChargeOrder | null;
  /** The POS ticket: nothing is created until the charge is sent. */
  prepare?: Prepare | null;
  /** A charge already waiting on the machine: open straight on it. */
  resume?: PointCharge | null;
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
  prepare: currentPrepare,
  resume,
  onClose,
  onPaid,
}: PointChargeDialogProps) {
  const open = Boolean(current || currentPrepare);
  const order = useLastValue(current, () => open);
  const prepare = useLastValue(currentPrepare ?? null, () => open);
  const resumed = useLastValue(resume ?? null);
  // From the POS ticket: the order the dialog created (for the title).
  const [created, setCreated] = useState<ChargeOrder | null>(null);
  const titled = order ?? created;
  return (
    <ResponsiveModal
      open={open}
      onOpenChange={(next) => !next && onClose()}
      onOpenChangeComplete={(next) => !next && setCreated(null)}
      title={titled ? `Cobrar pedido #${titled.number}` : "Cobrar na maquininha"}
      description="Envie o valor para a maquininha do Mercado Pago."
      // A stray tap outside must not lose the charge: only its buttons close it.
      dismissible={false}
      // The flow draws its own top (the amount first); the title stays for screen readers.
      hideHeader
      className="sm:max-w-md"
    >
      {(order || prepare) && (
        <ChargeFlow
          key={order?.id ?? "new"}
          storeId={storeId}
          area={area}
          given={order ?? null}
          prepare={order ? null : prepare}
          resume={order && resumed?.order.id === order.id ? resumed : null}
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
  prepare: Prepare | null;
  resume: PointCharge | null;
  onClose: () => void;
  onPaid?: () => void;
}) {
  // From the POS ticket, the order exists once "Enviar para a maquininha" created it.
  const [created, setCreated] = useState<ChargeOrder | null>(null);
  const order = given ?? created;
  const total = order?.total ?? prepare?.total ?? 0;
  const [creating, setCreating] = useState(false);
  const config = usePointConfig(storeId, area);
  const [send, { isLoading: sending }] = useChargeOnPointMutation();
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

  const [own, setCharge] = useState<PointCharge | null>(resume);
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
  const waitingHere = (order && waiting?.find((candidate) => candidate.order.id === order.id)) ?? null;
  const charge = own ?? waitingHere;

  const { restart } = useFollowPointCharge({ storeId, area, charge, onSettled: setCharge, onPaid });

  const start = async () => {
    setError(null);
    setBusy(null);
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
    const input = {
      terminalId: terminal ?? undefined,
      paymentType: picked,
      installments: picked === "credit_card" ? installments : undefined,
    };
    // A dropped connection resent with the same key never charges twice.
    const scope = `point:${target.id}`;
    try {
      const sent = await send({
        storeId,
        area,
        orderId: target.id,
        input,
        idempotencyKey: stableIdempotencyKey(scope, input),
      }).unwrap();
      releaseIdempotencyKey(scope);
      restart();
      setCharge(sent);
    } catch (err) {
      const details = (err as { data?: { details?: BusyMachine } }).data?.details;
      if (errorCode(err) === "E_TERMINAL_BUSY" && details) setBusy(details);
      setError(getErrorMessage(err as { data?: { error?: string } }, "Não foi possível enviar para a maquininha."));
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
      setCharge(await cancel({ storeId, area, orderId: charge.order.id, paymentId: charge.id }).unwrap());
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
    setCharge(await simulate({ storeId, area, orderId: charge.order.id, paymentId: charge.id, approve }).unwrap());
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
          {(charge?.order ?? order) ? `Pedido #${(charge?.order ?? order)!.number}` : "Novo pedido"}
          <span aria-hidden>·</span>
          {machine}
        </span>
        <p className="text-4xl font-black tracking-tight tabular-nums">{formatCurrencyBRL(total)}</p>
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
              closeLabel={order ? "Cobrar depois" : "Voltar ao ticket"}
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
          ) : charge.status === "approved" ? (
            <ApprovedStep charge={charge} machine={machine} held={held} onClose={onClose} />
          ) : (
            <EndedStep charge={charge} held={held} onRetry={() => setCharge(null)} onClose={onClose} />
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
