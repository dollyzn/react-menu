"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { useSecureAccountMutation } from "@/redux/features/auth/authApi";

const errorCode = (error: unknown) => (error as { data?: { code?: string } } | undefined)?.data?.code;
/** Expired, unknown, or cut short (a token the API's validator refuses). */
const isLinkError = (error: unknown) => ["E_SECURE_LINK_INVALID", "E_VALIDATION_ERROR"].includes(errorCode(error) ?? "");

/**
 * One button that POSTs the e-mail's token. Opening the link changes nothing:
 * mail scanners open links, and only a person should end the sessions.
 */
export function SecureAccountForm() {
  const token = useSearchParams().get("token");
  const [secure, { isLoading, isSuccess, error }] = useSecureAccountMutation();
  const [failed, setFailed] = useState(false);
  const linkInvalid = !token || isLinkError(error);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFailed(false);
    try {
      await secure({ token: token! }).unwrap();
    } catch (err) {
      // An invalid link has its own screen below; anything else is shown here.
      if (!isLinkError(err)) setFailed(true);
    }
  };

  if (isSuccess) {
    return (
      <div className="flex flex-col gap-4" role="status">
        <div className="flex items-start gap-3 rounded-xl border bg-muted/40 p-4 text-sm">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" />
          <p>
            <span className="font-medium">Pronto: ninguém mais está na sua conta.</span>{" "}
            <span className="text-muted-foreground">
              Enviamos um link para o seu e-mail. Troque a senha por ele antes de entrar de novo.
            </span>
          </p>
        </div>
        <Link href="/app/login" className={buttonVariants({ variant: "outline", className: "w-full" })}>
          Ir para o login
        </Link>
      </div>
    );
  }

  if (linkInvalid) {
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertDescription>
            {token ? "Este link expirou." : "Link incompleto."} Troque a senha em &quot;Esqueci minha senha&quot;: isso
            também encerra todos os acessos da conta.
          </AlertDescription>
        </Alert>
        <Link href="/app/forgot-password" className={buttonVariants({ className: "w-full" })}>
          Trocar a senha
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" aria-describedby="secure-account-problem">
      <Button type="submit" variant="destructive" className="w-full" loading={isLoading}>
        <ShieldAlert />
        Encerrar todos os acessos
      </Button>
      <div id="secure-account-problem" aria-live="polite">
        {failed && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertDescription>Não foi possível agora. Tente de novo.</AlertDescription>
          </Alert>
        )}
      </div>
      <Link href="/app/login" className={buttonVariants({ variant: "ghost", className: "w-full" })}>
        Fui eu, voltar
      </Link>
    </form>
  );
}
