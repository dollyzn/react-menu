"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { useSecureAccountMutation } from "@/redux/features/auth/authApi";
import { AuthShell } from "../_components/auth-shell";

const errorCode = (error: unknown) => (error as { data?: { code?: string } } | undefined)?.data?.code;
/** Expired or unknown (E_SECURE_LINK_INVALID), or cut short (the API's validator refuses it). */
const linkProblem = (error: unknown) =>
  errorCode(error) === "E_SECURE_LINK_INVALID"
    ? ("expired" as const)
    : errorCode(error) === "E_VALIDATION_ERROR"
      ? ("incomplete" as const)
      : null;

/**
 * One button that POSTs the e-mail's token. Opening the link changes nothing:
 * mail scanners open links, and only a person should end the sessions.
 */
export function SecureAccount({ token }: { token: string | null }) {
  const [secure, { isLoading, isSuccess, error }] = useSecureAccountMutation();
  const [failed, setFailed] = useState(false);
  const problem = token ? linkProblem(error) : "incomplete";

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFailed(false);
    try {
      await secure({ token: token! }).unwrap();
    } catch (err) {
      // A bad link has its own screen below; anything else is shown here.
      if (!linkProblem(err)) setFailed(true);
    }
  };

  if (isSuccess) {
    return (
      <AuthShell
        title="Acessos encerrados"
        description="Ninguém mais está na sua conta, nem neste aparelho."
      >
        <div className="flex flex-col gap-4" role="status">
          <div className="flex items-start gap-3 rounded-xl border bg-muted/40 p-4 text-sm">
            <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" />
            <p>
              <span className="font-medium">Enviamos um link para o seu e-mail.</span>{" "}
              <span className="text-muted-foreground">Troque a senha por ele antes de entrar de novo.</span>
            </p>
          </div>
          <Link href="/app/login" className={buttonVariants({ variant: "outline", className: "w-full" })}>
            Ir para o login
          </Link>
        </div>
      </AuthShell>
    );
  }

  if (problem) {
    return (
      <AuthShell
        title={problem === "expired" ? "Link expirado" : "Link incompleto"}
        description={
          problem === "expired"
            ? "Este link já não vale."
            : "O endereço chegou cortado. Abra o botão do e-mail de novo, ou copie o endereço inteiro."
        }
      >
        <div className="flex flex-col gap-4">
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertDescription>
              Troque a senha em &quot;Esqueci minha senha&quot;: isso também encerra todos os acessos da conta.
            </AlertDescription>
          </Alert>
          <Link href="/app/forgot-password" className={buttonVariants({ className: "w-full" })}>
            Trocar a senha
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Não foi você?"
      description="Vamos tirar todos os aparelhos da sua conta, inclusive este e os de confiança, e mandar para o seu e-mail um link para trocar a senha."
    >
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
    </AuthShell>
  );
}
