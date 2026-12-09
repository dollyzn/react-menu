import type { Metadata } from "next";
import { SecureAccount } from "./secure-account-form";

export const metadata: Metadata = { title: "Proteger a conta" };

/** "Não foi você?" from the new-sign-in e-mail (ADR 0028). */
export default async function SecureAccountPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return <SecureAccount token={token ?? null} />;
}
