"use client";

import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { AlertTriangle, Check, Copy, FlaskConical, QrCode } from "lucide-react";
import type { PublicOrder, PublicPaymentRequest } from "@react-menu/contracts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useCopied } from "@/hooks/use-copied";
import { useNow } from "@/hooks/use-now";
import { releaseIdempotencyKey, stableIdempotencyKey } from "@/lib/idempotency";
import { usePayOrderMutation, useSimulatePaymentMutation } from "@/redux/features/public/publicApi";
import { useAppDispatch, useAppSelector } from "@/redux/hooks";
import { rememberEmail } from "@/redux/slices/customer";
import { paymentErrorText } from "../_lib/payment-error";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Pix: the e-mail for the receipt, then the QR code and the code to copy until it is paid or expires. */
export function PixPayment({ order }: { order: PublicOrder }) {
  const { copied, copy } = useCopied();
  const dispatch = useAppDispatch();
  const savedEmail = useAppSelector((state) => state.customer.email) ?? "";
  const [email, setEmail] = useState(savedEmail);
  const [error, setError] = useState<string | null>(null);
  const [pay, { isLoading }] = usePayOrderMutation();
  const [simulate, { isLoading: simulating }] = useSimulatePaymentMutation();
  const now = useNow(1000);

  const payment = order.payment?.method === "pix" ? order.payment : null;
  const pix = payment?.pix;
  const expiresAt = pix?.expiresAt ? new Date(pix.expiresAt).getTime() : null;
  const secondsLeft = expiresAt ? Math.max(0, Math.floor((expiresAt - now) / 1000)) : null;
  const expired = payment?.status === "expired" || secondsLeft === 0;

  const generate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!EMAIL.test(email.trim())) {
      setError("Informe um e-mail válido.");
      return;
    }
    setError(null);
    const input: PublicPaymentRequest = { method: "pix", payer: { email: email.trim() } };
    const scope = `pay:${order.publicToken}:pix`;
    try {
      await pay({
        token: order.publicToken,
        input,
        idempotencyKey: stableIdempotencyKey(scope, input),
      }).unwrap();
      releaseIdempotencyKey(scope);
      dispatch(rememberEmail(email.trim()));
    } catch (err) {
      setError(paymentErrorText(err));
    }
  };

  if (pix && !expired) {
    return (
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="rounded-2xl bg-white p-3 shadow-sm" role="img" aria-label="QR Code do Pix">
          <QRCodeSVG value={pix.qrCode} size={208} marginSize={0} />
        </div>
        <p className="text-sm text-muted-foreground">
          Abra o app do seu banco, escolha <strong>Pix › Ler QR Code</strong> ou use o código abaixo.
        </p>
        <div className="flex w-full items-center gap-2 rounded-xl border bg-muted/40 p-2">
          <code className="min-w-0 flex-1 truncate text-left text-xs" title={pix.qrCode}>
            {pix.qrCode}
          </code>
          <Button size="sm" className="min-w-24" onClick={() => void copy(pix.qrCode)}>
            {copied ? <Check /> : <Copy />} {copied ? "Copiado!" : "Copiar"}
          </Button>
        </div>
        <p className="flex items-center gap-2 text-sm font-medium" aria-live="polite">
          <Spinner className="text-primary" aria-hidden />
          Aguardando o pagamento… a confirmação aparece aqui sozinha.
        </p>
        {secondsLeft !== null && (
          <p className="text-xs text-muted-foreground tabular-nums">
            Expira em {String(Math.floor(secondsLeft / 60)).padStart(2, "0")}:
            {String(secondsLeft % 60).padStart(2, "0")}
          </p>
        )}
        {payment?.simulated && (
          <Button
            variant="outline"
            size="sm"
            loading={simulating}
            onClick={() => void simulate(order.publicToken)}
          >
            <FlaskConical /> Simular pagamento aprovado (modo de teste)
          </Button>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={generate} className="flex flex-col gap-3">
      {expired && (
        <Alert>
          <AlertTriangle />
          <AlertDescription>Este Pix expirou. Gere um novo para pagar.</AlertDescription>
        </Alert>
      )}
      <Field>
        <FieldLabel htmlFor="pix-email">Seu e-mail</FieldLabel>
        <Input
          id="pix-email"
          type="email"
          inputMode="email"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="voce@exemplo.com"
        />
        <FieldDescription>Enviamos o recibo do pedido para este e-mail.</FieldDescription>
      </Field>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" size="lg" className="w-full rounded-full" loading={isLoading}>
        <QrCode /> Gerar Pix
      </Button>
    </form>
  );
}
