"use client";

import { useCallback, useState } from "react";
import { ArrowLeft } from "lucide-react";
import type { CustomerLoginChallenge, PublicMenu } from "@react-menu/contracts";
import { CodeInput } from "@/components/app/auth/code-input";
import { Icons } from "@/components/app/icons";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useClaimCustomerLoginMutation, useStartCustomerLoginMutation } from "@/redux/features/public/publicApi";
import { useAppDispatch, useAppSelector } from "@/redux/hooks";
import { linkStore } from "@/redux/slices/customer";
import { errorCode, getErrorMessage } from "@/utils/get-error-message";
import { formatPhoneBR } from "@/utils/string";
import { WHATSAPP_BUTTON } from "../_lib/whatsapp-button";
import { MessageStep } from "./whatsapp-message-step";
import { WhatsAppPanel } from "./whatsapp-panel";

type Step =
  | { kind: "idle" }
  | { kind: "message"; challenge: Extract<CustomerLoginChallenge, { method: "message" }>; opened: boolean }
  | { kind: "phone" }
  | { kind: "code"; challenge: Extract<CustomerLoginChallenge, { method: "code" }> };

/** Signed out: the message to send (or a code to type) that proves the phone. */
export function WhatsAppSignInFlow({
  id,
  className,
  store,
  codeAvailable,
}: {
  id: string;
  className?: string;
  store: Pick<PublicMenu["store"], "name" | "slug">;
  codeAvailable: boolean;
}) {
  const dispatch = useAppDispatch();
  const rememberedPhone = useAppSelector((state) => state.customer.phone);
  const [start, { isLoading: starting }] = useStartCustomerLoginMutation();
  const [claim, { isLoading: claiming }] = useClaimCustomerLoginMutation();
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [phone, setPhone] = useState(() => formatPhoneBR(rememberedPhone));
  const [code, setCode] = useState("");
  const [shake, setShake] = useState(0);

  const signedIn = useCallback(
    (customerToken: string) => {
      dispatch(linkStore({ storeSlug: store.slug, token: customerToken }));
    },
    [dispatch, store.slug]
  );

  const expired = useCallback(() => {
    setStep({ kind: "idle" });
    setCode("");
    setError("O tempo para entrar acabou. Comece de novo.");
  }, []);

  const goTo = (next: Step) => {
    setError(null);
    setStep(next);
  };

  /**
   * One tap: the tab for WhatsApp opens right in the tap (after the request
   * the browser would block it) and goes to the wa.me link once the code
   * exists. Blocked anyway, the step's "Abrir o WhatsApp" is still there.
   */
  const byMessage = async () => {
    setError(null);
    const tab = window.open("", "_blank");
    try {
      const challenge = await start({ slug: store.slug, input: { method: "message" } }).unwrap();
      if (challenge.method !== "message") return tab?.close();
      if (tab && !tab.closed) {
        tab.opener = null;
        tab.location.href = challenge.link;
      }
      setStep({ kind: "message", challenge, opened: Boolean(tab) });
    } catch (err) {
      tab?.close();
      setError(getErrorMessage(err, "Não foi possível começar agora. Tente de novo."));
    }
  };

  const sendCode = async () => {
    setError(null);
    if (phone.replace(/\D/g, "").length < 10) {
      setError("Informe o celular com DDD.");
      return;
    }
    try {
      const challenge = await start({ slug: store.slug, input: { method: "code", phone } }).unwrap();
      if (challenge.method === "code") {
        setCode("");
        setStep({ kind: "code", challenge });
      }
    } catch (err) {
      setError(getErrorMessage(err, "Não foi possível enviar o código."));
    }
  };

  const checkCode = async (value: string) => {
    if (step.kind !== "code") return;
    setError(null);
    try {
      const result = await claim({
        slug: store.slug,
        id: step.challenge.id,
        secret: step.challenge.secret,
        code: value,
      }).unwrap();
      if (result.status === "verified") signedIn(result.customerToken);
    } catch (err) {
      if (errorCode(err) === "E_LOGIN_EXPIRED") return expired();
      setCode("");
      setShake((value) => value + 1);
      setError(getErrorMessage(err, "Código incorreto."));
    }
  };

  const errorLine = error && <FieldError>{error}</FieldError>;

  if (step.kind === "message") {
    return (
      <WhatsAppPanel id={id} className={className} title="Envie a mensagem no WhatsApp" description="É assim que confirmamos que o número é seu.">
        <MessageStep
          store={store}
          challenge={step.challenge}
          opened={step.opened}
          onVerified={signedIn}
          onExpired={expired}
          onCancel={() => goTo({ kind: "idle" })}
        />
      </WhatsAppPanel>
    );
  }

  if (step.kind === "phone" || step.kind === "code") {
    return (
      <WhatsAppPanel
        id={id}
        className={className}
        title="Receber um código"
        description={
          step.kind === "code"
            ? `Mandamos um código pelo WhatsApp para ${step.challenge.phone}.`
            : "A loja manda um código de 6 dígitos para o seu WhatsApp."
        }
      >
        {step.kind === "phone" ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void sendCode();
            }}
          >
            <Field data-invalid={Boolean(error)}>
              <FieldLabel htmlFor={`${id}-phone`}>Seu celular (WhatsApp)</FieldLabel>
              <Input
                id={`${id}-phone`}
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                placeholder="(11) 98765-4321"
                value={phone}
                aria-invalid={Boolean(error)}
                onChange={(event) => setPhone(formatPhoneBR(event.target.value))}
              />
              {errorLine}
            </Field>
            <Button type="submit" size="lg" className="h-11 w-full rounded-full" loading={starting}>
              Enviar código
            </Button>
          </form>
        ) : (
          <>
            <CodeInput
              value={code}
              onChange={setCode}
              onComplete={(value) => void checkCode(value)}
              state={error ? "error" : "idle"}
              shake={shake}
              disabled={claiming}
              autoFocus
            />
            {error && <p className="text-center text-sm text-destructive">{error}</p>}
          </>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="self-center rounded-full text-muted-foreground"
          onClick={() => goTo(step.kind === "code" ? { kind: "phone" } : { kind: "idle" })}
        >
          <ArrowLeft /> {step.kind === "code" ? "Trocar o número ou pedir outro" : "Voltar"}
        </Button>
      </WhatsAppPanel>
    );
  }

  return (
    <WhatsAppPanel
      id={id}
      className={className}
      title="Veja todos os seus pedidos"
      description={<>Na {store.name}, em qualquer celular, inclusive os feitos no balcão.</>}
    >
      <Button size="lg" className={cn("h-11 w-full", WHATSAPP_BUTTON)} loading={starting} onClick={() => void byMessage()}>
        <Icons.whatsapp /> Continuar com WhatsApp
      </Button>
      {errorLine}
      <p className="text-center text-xs text-muted-foreground">
        Você manda uma mensagem pronta para a loja. Sem senha e sem cadastro.
      </p>
      {codeAvailable && (
        <Button variant="link" size="sm" className="self-center" onClick={() => goTo({ kind: "phone" })}>
          Prefiro receber um código
        </Button>
      )}
    </WhatsAppPanel>
  );
}
