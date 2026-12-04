import type { Metadata } from "next";
import Link from "next/link";
import { LayoutDashboard, SearchX, UtensilsCrossed } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { PipoLine, PipoStatus } from "@/components/app/assistant/pipo-status";
import { StatusScreen } from "@/components/app/status-screen";

export const metadata: Metadata = { title: "Página não encontrada" };

/** Panel 404 (unknown /app/* URLs and notFound() in staff pages). */
export default function StaffNotFound() {
  return (
    <StatusScreen
      icon={SearchX}
      media={<PipoStatus mood="searching" icon={<SearchX className="size-8" aria-hidden />} />}
      code="404"
      title="Página não encontrada"
      description={
        <PipoLine
          pipo="O Pipo procurou, mas esta página do painel não existe ou o link está incompleto. Volte para as suas lojas e siga pelo menu."
          plain="Esta página do painel não existe ou o link está incompleto. Volte para as suas lojas e siga pelo menu."
        />
      }
    >
      <Link href="/app/stores" className={buttonVariants({ size: "lg" })}>
        <LayoutDashboard />
        Voltar ao painel
      </Link>
      <Link href="/" className={buttonVariants({ variant: "outline", size: "lg" })}>
        <UtensilsCrossed />
        Ver o cardápio
      </Link>
    </StatusScreen>
  );
}
