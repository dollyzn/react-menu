import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthShell } from "../_components/auth-shell";
import { SecureAccountForm } from "./secure-account-form";

export const metadata: Metadata = { title: "Proteger a conta" };

/** "Não foi você?" from the new-sign-in e-mail (ADR 0028). */
export default function SecureAccountPage() {
  return (
    <AuthShell
      title="Não foi você?"
      description="Vamos tirar todos os aparelhos da sua conta, inclusive este e os de confiança, e mandar para o seu e-mail um link para trocar a senha."
    >
      <Suspense>
        <SecureAccountForm />
      </Suspense>
    </AuthShell>
  );
}
