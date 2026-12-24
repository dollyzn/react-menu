"use client";

import type { RefObject } from "react";
import { Radio } from "@base-ui/react/radio";
import { motion } from "motion/react-sync";
import {
  Check,
  CircleCheck,
  CircleX,
  Clock,
  CreditCard,
  FlaskConical,
  QrCode,
  RotateCcw,
  SmartphoneNfc,
  TriangleAlert,
  Wallet,
  X,
} from "lucide-react";
import type { AnyPointCharge, PointPaymentType } from "@react-menu/contracts";
import { Button } from "@/components/ui/button";
import { RadioGroup } from "@/components/ui/radio-group";
import { useNow } from "@/hooks/use-now";
import { cardRejection } from "@/lib/payment-methods";
import { cn } from "@/lib/utils";
import { formatCurrencyBRL } from "@/utils/string";
import { batchLabel, isGoingBack } from "./charge-subject";

/**
 * The steps of "Cobrar na maquininha" (`PointChargeDialog`): choose how,
 * wait for the machine, and how it ended. They only draw; the dialog keeps
 * the state and talks to the API.
 */

export type Choice = PointPaymentType;

export const CHOICES: Record<Choice, { label: string; hint: string; icon: typeof CreditCard }> = {
  credit_card: { label: "Crédito", hint: "À vista", icon: CreditCard },
  debit_card: { label: "Débito", hint: "Na hora", icon: Wallet },
  qr: { label: "Pix / QR", hint: "QR no visor", icon: QrCode },
};

/** Why a charge didn't go through, for the counter. */
export function chargeProblem(charge: AnyPointCharge) {
  if (isGoingBack(charge)) {
    return charge.order
      ? "O pagamento não foi necessário: o valor volta para o cliente."
      : "Um dos pedidos já tinha sido recebido de outra forma. O valor inteiro volta para o cliente e nenhum pedido foi pago por esta cobrança.";
  }
  if (charge.status === "expired") {
    switch (charge.statusDetail) {
      case "canceled_on_terminal":
        return "Cancelada na maquininha.";
      case "canceled_by_api":
        return "Cobrança cancelada.";
      default:
        return "A cobrança expirou na maquininha.";
    }
  }
  // Never reached the machine, as far as we know: nothing to do with the card.
  if (charge.statusDetail === "no_answer")
    return "O Mercado Pago não respondeu. Confira se a cobrança aparece na maquininha antes de tentar de novo.";
  if (charge.statusDetail === "not_sent") return "A cobrança não chegou à maquininha. Tente de novo.";
  if (charge.statusDetail === "rejected_other_reason") return "Cartão recusado pelo banco. Tente outro cartão.";
  return cardRejection(charge.statusDetail);
}

/** A machine charge's other order: the machine is busy with it. */
export type BusyMachine = { orderId: string; orderNumber: number; paymentId: string };

/** How the customer pays, the installments and which machine, then "Cobrar". */
export function ChooseStep({
  choices,
  picked,
  onPick,
  maxInstallments,
  installments,
  onInstallments,
  total,
  terminals,
  terminal,
  onTerminal,
  machine,
  error,
  busy,
  busyOnTerminal,
  cancelling,
  onFreeMachine,
  sending,
  onStart,
  closeLabel,
  onClose,
}: {
  choices: Choice[];
  picked: Choice;
  onPick: (choice: Choice) => void;
  maxInstallments: number;
  installments: number;
  onInstallments: (count: number) => void;
  total: number;
  terminals: { id: string; name: string }[];
  terminal: string | null;
  onTerminal: (terminalId: string) => void;
  machine: string;
  error: string | null;
  /** The machine is busy with another order's charge: offers to cancel it. */
  busy: BusyMachine | null;
  /** That other charge is on the machine's screen: only the machine cancels it. */
  busyOnTerminal: boolean;
  cancelling: boolean;
  onFreeMachine: () => Promise<void>;
  /** Creating the order or sending the charge. */
  sending: boolean;
  onStart: () => Promise<void>;
  closeLabel: string;
  onClose: () => void;
}) {
  return (
      <>
        <div className="flex flex-col gap-5 px-4 pb-4">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Como o cliente vai pagar
            </legend>
            <RadioGroup
              aria-label="Forma de pagamento na maquininha"
              value={picked}
              onValueChange={(value) => onPick(value as Choice)}
              className="grid grid-cols-2 gap-2"
            >
              {choices.map((value) => {
                const { label, hint, icon: Icon } = CHOICES[value];
                return (
                  <Radio.Root
                    key={value}
                    value={value}
                    aria-label={label}
                    className="group relative flex items-center gap-3 rounded-2xl border bg-card p-3 text-left transition-all outline-none hover:border-primary/40 focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:border-primary data-checked:bg-primary/5 data-checked:shadow-sm"
                  >
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground transition-colors group-data-checked:bg-primary group-data-checked:text-primary-foreground">
                      <Icon className="size-5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold">{label}</span>
                      <span className="block text-xs leading-tight text-muted-foreground">
                        {value === "credit_card" && maxInstallments > 1
                          ? `Até ${maxInstallments}x`
                          : hint}
                      </span>
                    </span>
                    <span className="absolute top-2 right-2 hidden size-4 items-center justify-center rounded-full bg-primary text-primary-foreground group-data-checked:flex">
                      <Check className="size-3" strokeWidth={3} />
                    </span>
                  </Radio.Root>
                );
              })}
            </RadioGroup>
          </fieldset>

          {picked === "credit_card" && maxInstallments > 1 && (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Parcelas
              </legend>
              <RadioGroup
                aria-label="Parcelas"
                value={String(installments)}
                onValueChange={(value) => onInstallments(Number(value))}
                className="flex flex-wrap gap-2"
              >
                {Array.from({ length: maxInstallments }, (_, index) => index + 1).map((count) => (
                  <Radio.Root
                    key={count}
                    value={String(count)}
                    className="flex flex-col items-start rounded-xl border px-3 py-2 text-left transition-colors outline-none hover:border-primary/40 focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:border-primary data-checked:bg-primary/5"
                  >
                    <span className="text-sm font-semibold">{count === 1 ? "À vista" : `${count}x`}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {count === 1 ? formatCurrencyBRL(total) : `de ${formatCurrencyBRL(total / count)}`}
                    </span>
                  </Radio.Root>
                ))}
              </RadioGroup>
            </fieldset>
          )}

          {terminals.length > 1 && (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Maquininha
              </legend>
              <RadioGroup
                aria-label="Maquininha"
                value={terminal ?? undefined}
                onValueChange={(value) => onTerminal(value as string)}
                className="flex flex-wrap gap-2"
              >
                {terminals.map((option) => (
                  <Radio.Root
                    key={option.id}
                    value={option.id}
                    className="flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors outline-none hover:border-primary/40 focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground"
                  >
                    <SmartphoneNfc className="size-4" /> {option.name}
                  </Radio.Root>
                ))}
              </RadioGroup>
            </fieldset>
          )}

          {error && (
            <div role="alert" className="flex flex-col gap-2 rounded-2xl bg-destructive/10 p-3 text-sm text-destructive">
              <p className="flex items-start gap-2">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {error}
              </p>
              {busy && !busyOnTerminal && (
                <Button
                  variant="outline"
                  size="sm"
                  className="self-start border-destructive/40 bg-background text-destructive hover:bg-destructive/10"
                  loading={cancelling}
                  onClick={() => void onFreeMachine()}
                >
                  Cancelar a cobrança do pedido #{busy.orderNumber}
                </Button>
              )}
            </div>
          )}
        </div>

        <Footer>
          <Button
            size="lg"
            className="h-12 w-full rounded-xl text-base shadow-sm"
            loading={sending}
            onClick={() => void onStart()}
          >
            <SmartphoneNfc /> Cobrar {formatCurrencyBRL(total)} na {machine}
          </Button>
          <Button variant="ghost" className="w-full" disabled={sending} onClick={onClose}>
            {closeLabel}
          </Button>
        </Footer>
      </>
  );
}

/** The charge is on the machine: the customer pays there. */
export function WaitingStep({
  charge,
  machine,
  held,
  simulating,
  onAnswer,
  onTerminal,
  error,
  cancelling,
  onStop,
  laterRef,
  onClose,
}: {
  charge: AnyPointCharge;
  machine: string;
  /** Held from the kitchen until paid ("Cozinha só depois do pagamento"). */
  held: boolean;
  simulating: boolean;
  onAnswer: (approve: boolean) => Promise<void>;
  /** Already on the machine's screen: only the machine cancels it. */
  onTerminal: boolean;
  error: string | null;
  cancelling: boolean;
  onStop: () => Promise<void>;
  /** "Continuar depois": focus lands here when the cancel button goes away. */
  laterRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  return (
      <>
        <div className="flex flex-col items-center gap-4 px-4 pb-5 text-center">
          <MachineWaiting />
          <div role="status" className="flex flex-col gap-1">
            <p className="text-lg font-semibold">Aguardando pagamento na maquininha</p>
            <p className="text-sm text-balance text-muted-foreground">
              Peça para o cliente inserir ou aproximar o cartão na {machine}.
            </p>
          </div>
          <Progress steps={["Enviado", "Na maquininha", "Pago"]} current={1} />
          <Countdown until={charge.expiresAt} />
          {charge.simulated && (
            <div className="flex w-full flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground sm:justify-between">
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <FlaskConical className="size-3.5" /> Teste
              </span>
              <span className="flex gap-1">
                <Button size="xs" variant="outline" loading={simulating} onClick={() => void onAnswer(true)}>
                  Simular aprovação
                </Button>
                <Button size="xs" variant="ghost" disabled={simulating} onClick={() => void onAnswer(false)}>
                  Simular recusa
                </Button>
              </span>
            </div>
          )}
          {onTerminal && (
            <div role="alert" className="flex w-full items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 p-3 text-left text-sm">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
              <span>
                <span className="block font-semibold">Já está na {machine}: cancele por lá</span>
                Segure o botão vermelho da maquininha e confirme. Esta tela muda sozinha quando ela cancelar.
              </span>
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <Footer
          hint={
            held
              ? "O pedido vai para a cozinha quando o pagamento for aprovado. A cobrança continua na maquininha e fica na barra “Na maquininha”."
              : "A cobrança continua na maquininha e fica na barra “Na maquininha”."
          }
        >
          {/* Once on the machine only the machine cancels it: no button that can't. */}
          <div className={cn("grid w-full gap-2", !onTerminal && "grid-cols-2")}>
            {!onTerminal && (
              <Button
                variant="outline"
                className="h-11 rounded-xl text-destructive hover:bg-destructive/10 hover:text-destructive"
                loading={cancelling}
                onClick={() => void onStop()}
              >
                <X /> Cancelar cobrança
              </Button>
            )}
            <Button ref={laterRef} variant="secondary" className="h-11 rounded-xl" onClick={onClose}>
              Continuar depois
            </Button>
          </div>
        </Footer>
      </>
  );
}

/** Paid on the machine. */
export function ApprovedStep({
  charge,
  machine,
  held,
  onClose,
}: {
  charge: AnyPointCharge;
  machine: string;
  held: boolean;
  onClose: () => void;
}) {
  return (
      <>
        <Outcome
          tone="success"
          title="Pagamento aprovado"
          text={
            !charge.order
              ? `${batchLabel(charge)} pagos na ${machine}.`
              : held
                ? `Pedido #${charge.order.number} pago na ${machine} e enviado para a cozinha.`
                : `Pedido #${charge.order.number} pago na ${machine}.`
          }
        />
        <Footer>
          <Button size="lg" className="h-12 w-full rounded-xl text-base" onClick={onClose}>
            Concluir
          </Button>
        </Footer>
      </>
  );
}

/** Refused, expired or cancelled: try again or leave it for later. */
export function EndedStep({
  charge,
  held,
  onRetry,
  onClose,
}: {
  charge: AnyPointCharge;
  held: boolean;
  onRetry: () => void;
  onClose: () => void;
}) {
  const goingBack = isGoingBack(charge);
  const unsent = charge.statusDetail === "no_answer" || charge.statusDetail === "not_sent";
  return (
      <>
        <Outcome
          tone={charge.status === "rejected" ? "danger" : "muted"}
          title={
            goingBack
              ? "Pagamento devolvido"
              : unsent
                ? "Cobrança não enviada"
                : charge.status === "rejected"
                  ? "Pagamento recusado"
                  : "Cobrança encerrada"
          }
          text={
            held
              ? `${chargeProblem(charge)} O pedido ainda não foi para a cozinha: tente de novo, ou receba de outro jeito no quadro de pedidos.`
              : chargeProblem(charge)
          }
        />
        <Footer>
          {/* Given back: what is owed changed, so it starts again from the list. */}
          {!goingBack && (
            <Button size="lg" className="h-12 w-full rounded-xl text-base" onClick={onRetry}>
              <RotateCcw /> Tentar de novo
            </Button>
          )}
          <Button variant="ghost" className="w-full" onClick={onClose}>
            {goingBack ? "Fechar" : "Agora não"}
          </Button>
        </Footer>
      </>
  );
}

/** The dialog's bottom: actions (and a line of context), apart from the content. */
function Footer({ hint, children }: { hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 border-t bg-muted/30 p-4">
      {children}
      {hint && <p className="text-center text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** A card machine with waves going out: the charge is on its screen. */
function MachineWaiting() {
  return (
    <div className="relative flex size-28 items-center justify-center" aria-hidden>
      {[0, 0.6, 1.2].map((delay) => (
        <motion.span
          key={delay}
          className="absolute inset-4 rounded-full border-2 border-primary/40"
          initial={{ scale: 0.8, opacity: 0.6 }}
          animate={{ scale: 1.5, opacity: 0 }}
          transition={{ duration: 1.8, repeat: Infinity, delay, ease: "easeOut" }}
        />
      ))}
      <span className="relative flex size-16 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-primary/30">
        <SmartphoneNfc className="size-8" />
      </span>
    </div>
  );
}

/** Enviado → Na maquininha → Pago. */
function Progress({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="flex w-full items-center gap-2" aria-label="Andamento da cobrança">
      {steps.map((label, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <li key={label} className="flex flex-1 flex-col items-center gap-1.5">
            <span
              className={cn(
                "h-1.5 w-full rounded-full bg-muted",
                done && "bg-primary",
                active && "animate-pulse bg-primary/60"
              )}
            />
            <span className={cn("text-[11px] text-muted-foreground", (done || active) && "font-medium text-foreground")}>
              {label}
              {active && <span className="sr-only"> (agora)</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** "Expira em 9:41": Mercado Pago drops the charge then. */
function Countdown({ until }: { until: string | null }) {
  const now = useNow(1000);
  if (!until) return null;
  const left = Math.max(0, Math.floor((new Date(until).getTime() - now) / 1000));
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
      <Clock className="size-3.5" /> Expira em {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
    </p>
  );
}

/** How it ended: paid, refused, cancelled. */
function Outcome({ tone, title, text }: { tone: "success" | "danger" | "muted"; title: string; text: string }) {
  const Icon = tone === "success" ? CircleCheck : CircleX;
  return (
    <div role={tone === "success" ? "status" : "alert"} className="flex flex-col items-center gap-3 px-4 pb-6 text-center">
      <motion.span
        initial={{ scale: 0.5, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 320, damping: 18 }}
        className={cn(
          "flex size-20 items-center justify-center rounded-full",
          tone === "success" && "bg-success/10 text-success",
          tone === "danger" && "bg-destructive/10 text-destructive",
          tone === "muted" && "bg-muted text-muted-foreground"
        )}
      >
        <Icon className="size-10" />
      </motion.span>
      <p className="text-lg font-semibold">{title}</p>
      <p className="max-w-72 text-sm text-balance text-muted-foreground">{text}</p>
    </div>
  );
}
