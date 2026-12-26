"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react-sync";
import { format, parseISO } from "date-fns";
import { Ban, Clock, MapPin, Phone, RotateCcw } from "lucide-react";
import type { OrderStatus } from "@react-menu/contracts";
import { InstallAppCard } from "@/components/app/pwa/install-app";
import { BorderBeam } from "@/components/ui/border-beam";
import { Button } from "@/components/ui/button";
import { Confetti, type ConfettiRef } from "@/components/ui/confetti";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useGetPublicOrderQuery } from "@/redux/features/public/publicApi";
import { useReorder } from "../_lib/customer-orders";
import { reachedAt } from "../_lib/reached-at";
import { useOrderRealtime } from "../_lib/use-order-realtime";
import { useReadyAlert } from "../_lib/use-ready-alert";
import { CustomerShell } from "./customer-shell";
import { OrderSummary } from "./order-summary";
import { OrderTimeline } from "./order-timeline";
import { PaymentPanel } from "./payment-panel";
import { ReadyAlertButton } from "./ready-alert-button";
import { RecentOrdersButton } from "./recent-orders";
import { WhatsAppFollow } from "./whatsapp-follow";

const HEADLINES: Record<OrderStatus, { title: string; subtitle: string }> = {
  pending_payment: { title: "Falta pagar", subtitle: "Assim que o pagamento for aprovado, a cozinha começa." },
  received: { title: "Recebemos seu pedido!", subtitle: "Ele já está na fila da cozinha." },
  preparing: { title: "Mão na massa!", subtitle: "Seus pastéis estão sendo preparados agora." },
  ready: { title: "Pronto! Pode vir buscar", subtitle: "Retire no balcão informando o número do pedido." },
  completed: { title: "Bom apetite!", subtitle: "Pedido retirado. Obrigado pela preferência." },
  cancelled: { title: "Pedido cancelado", subtitle: "Fale com a loja se tiver alguma dúvida." },
};

export function OrderTracking({ token }: { token: string }) {
  const confettiRef = useRef<ConfettiRef>(null);
  const previousStatus = useRef<OrderStatus | null>(null);
  const { data: order, isLoading, isError, fulfilledTimeStamp } = useGetPublicOrderQuery(token, {
    pollingInterval: 30_000,
    skipPollingIfUnfocused: true,
  });
  useOrderRealtime(token);
  const readyAlert = useReadyAlert(order?.status, order?.number, token);
  const reorder = useReorder();

  useEffect(() => {
    if (!order) return;
    if (previousStatus.current && previousStatus.current !== "ready" && order.status === "ready") {
      confettiRef.current?.fire({ particleCount: 140, spread: 80, origin: { y: 0.4 } });
    }
    previousStatus.current = order.status;
  }, [order]);

  if (isError) {
    return (
      <CustomerShell>
        <div className="flex flex-col items-center gap-3 py-24 text-center">
          <Ban className="size-10 text-muted-foreground" />
          <p className="font-semibold">Pedido não encontrado</p>
          <Button variant="outline" render={<Link href="/" />} nativeButton={false}>
            Voltar ao cardápio
          </Button>
        </div>
      </CustomerShell>
    );
  }

  if (isLoading || !order) {
    return (
      <CustomerShell>
        <div className="flex flex-col gap-4 py-8" aria-busy>
          <Skeleton className="h-40 w-full rounded-2xl" />
          <Skeleton className="h-56 w-full rounded-2xl" />
        </div>
      </CustomerShell>
    );
  }

  const headline = HEADLINES[order.status];
  // Live: from when it was read, the kitchen's queue ahead and its own pastries, fried.
  // Otherwise the store's fixed estimate from when it reached the kitchen.
  const inKitchen = order.status === "received" || order.status === "preparing";
  const wait = inKitchen && order.wait?.live && order.wait.minutes > 0 && fulfilledTimeStamp ? order.wait : null;
  const eta = !inKitchen
    ? null
    : format(
        wait
          ? new Date(fulfilledTimeStamp! + wait.minutes * 60_000)
          : new Date(parseISO(reachedAt(order, "received") ?? order.createdAt).getTime() + order.store.pickupEtaMinutes * 60_000),
        "HH:mm"
      );
  const isReady = order.status === "ready";

  return (
    <CustomerShell backHref={`/${order.store.slug}`} actions={<RecentOrdersButton />}>
      <Confetti ref={confettiRef} manualstart className="pointer-events-none fixed inset-0 z-50 size-full" />

      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className={cn(
          "relative overflow-hidden rounded-3xl border bg-card p-6 text-center shadow-sm",
          isReady && "border-success/40 bg-success/5"
        )}
      >
        {isReady && <BorderBeam size={120} duration={6} colorFrom="#10b981" colorTo="#f59e0b" />}
        <p className="text-sm text-muted-foreground">{order.store.name} · Pedido</p>
        <p className="mt-1 text-6xl font-black tracking-tight tabular-nums">#{order.number}</p>
        <AnimatePresence mode="wait">
          <motion.div
            key={order.status}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="mt-3 flex flex-col gap-1"
            aria-live="polite"
          >
            <h1 className="text-xl font-bold">{headline.title}</h1>
            <p className="text-sm text-muted-foreground">{headline.subtitle}</p>
          </motion.div>
        </AnimatePresence>

        {eta && (
          <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-sm">
            <Clock className="size-4 text-primary" />
            {wait ? `Pronto em ~${wait.minutes} min · por volta das ` : "Previsão: pronto por volta das "}
            {/* Read on the server and again in the browser: the minute may turn in between. */}
            <strong suppressHydrationWarning>{eta}</strong>
          </p>
        )}

        {order.whatsapp && <WhatsAppFollow follow={order.whatsapp} />}

        {readyAlert.supported && inKitchen && <ReadyAlertButton alert={readyAlert} />}
      </motion.section>

      {order.status === "pending_payment" && <PaymentPanel order={order} />}

      {order.status !== "cancelled" && order.status !== "pending_payment" && <OrderTimeline order={order} />}

      <OrderSummary order={order} />

      {(order.status === "completed" || order.status === "cancelled") && (
        <Button
          size="lg"
          className="mt-6 h-12 w-full rounded-full"
          onClick={() => reorder(order.publicToken, order.store.slug)}
        >
          <RotateCcw /> Pedir de novo
        </Button>
      )}

      {order.store.phone && (
        <Button
          variant="outline"
          className="mt-4 w-full rounded-full"
          render={<a href={`tel:+55${order.store.phone}`} />}
          nativeButton={false}
        >
          <Phone /> Ligar para a loja
        </Button>
      )}

      {order.store.address && (
        <p className="mt-4 flex items-center justify-center gap-1 text-sm text-muted-foreground">
          <MapPin className="size-4" /> Retirada em {order.store.address}
        </p>
      )}

      <InstallAppCard
        context="menu"
        title="Acompanhe seus pedidos pelo app"
        description={`Instale o cardápio da ${order.store.name} para pedir de novo e ver o andamento em um toque.`}
        className="mt-6"
      />
    </CustomerShell>
  );
}
