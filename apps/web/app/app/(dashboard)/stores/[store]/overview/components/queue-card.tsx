import Link from "next/link";
import { ArrowRight, ChefHat, Clock, Inbox, PackageCheck } from "lucide-react";
import type { DashboardToday } from "@react-menu/contracts";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCount, plural } from "@/lib/plural";
import { cn } from "@/lib/utils";

/** "Pedidos agora": how many orders are at each step. */
export function QueueCard({ data, base }: { data: DashboardToday; base: string }) {
  const { queue } = data;
  const steps = [
    { label: "Aguardando pagamento", value: queue.pendingPayment, icon: Clock },
    { label: "Recebidos", value: queue.received, icon: Inbox },
    { label: "Em preparo", value: queue.preparing, icon: ChefHat },
    { label: "Prontos para retirar", value: queue.ready, icon: PackageCheck },
  ];
  const open = queue.received + queue.preparing + queue.ready;
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Pedidos agora</CardTitle>
        <CardDescription>
          {open ? `${plural(open, "pedido", "pedidos")} em andamento` : "Nenhum pedido em andamento"}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4">
        <ul className="grid flex-1 grid-cols-2 gap-2" aria-label="Pedidos por etapa">
          {steps.map(({ label, value, icon: Icon }) => (
            <li key={label} className="flex flex-col justify-between gap-3 rounded-lg border bg-muted/30 p-3">
              <span className="flex size-8 items-center justify-center rounded-md bg-background text-muted-foreground ring-1 ring-border">
                <Icon className="size-4" aria-hidden />
              </span>
              <span>
                <span className="block text-2xl font-semibold">{formatCount(value)}</span>
                <span className="block text-xs text-muted-foreground">{label}</span>
              </span>
            </li>
          ))}
        </ul>
        <Link href={`${base}/orders`} className={cn(buttonVariants({ variant: "outline" }), "self-start")}>
          Abrir pedidos
          <ArrowRight />
        </Link>
      </CardContent>
    </Card>
  );
}
