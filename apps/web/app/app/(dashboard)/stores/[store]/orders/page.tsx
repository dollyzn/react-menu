"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQueryParam } from "@/hooks/use-query-param";
import { HandCoins, History, Plus, Radio } from "lucide-react";
import type { PointCharge } from "@react-menu/contracts";
import { buttonVariants } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useGetPayLaterSummaryQuery } from "@/redux/features/order/orderApi";
import { useStoreRole } from "@/hooks/use-store-role";
import { OrderDetailSheet } from "./order-detail-sheet";
import { OrderHistory } from "./order-history";
import { PayLaterList } from "./pay-later-list";
import { LiveBoard } from "./live-board";
import { PendingChargesBar } from "@/components/app/point/pending-charges-bar";
import { PointChargeDialog } from "@/components/app/point/point-charge-dialog";

export default function OrdersPage() {
  const { store: storeId } = useParams<{ store: string }>();
  const [view, setView] = useQueryParam("view");
  const [openOrderId, setOpenOrderId] = useQueryParam("pedido");
  const role = useStoreRole(storeId);
  const canOperate = role === "manager" || role === "attendant";
  /**
   * The history, cancelling and the day's totals are for managers (the API
   * refuses the rest of the team). Unknown role while loading: keep the view
   * asked for, so a manager's history doesn't flash the board first.
   */
  const isManager = role === "manager" || role === null;
  const history = view === "historico" && isManager;
  // "Pagar depois" (fiado) still open, any day: managers follow them.
  const payLater = view === "pagar-depois" && isManager;
  // The tab's count (cheap); realtime order events refresh it.
  const { data: owed } = useGetPayLaterSummaryQuery(storeId, { skip: role !== "manager", pollingInterval: 120_000 });
  /** A charge on the card machine, opened from the "Na maquininha" bar. */
  const [resuming, setResuming] = useState<PointCharge | null>(null);

  return (
    <div data-workspace className="flex flex-col gap-4 p-4 lg:p-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Pedidos</h1>
          <p className="text-sm text-muted-foreground">
            {history
              ? "Todos os pedidos da loja: busque, filtre por período e abra qualquer um."
              : payLater
                ? "Pedidos entregues para pagar depois (fiado), até serem pagos."
                : "Hoje, ao vivo. Entregue no balcão os pedidos prontos."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isManager && (
            <Tabs
              value={history ? "historico" : payLater ? "pagar-depois" : "ao-vivo"}
              onValueChange={(value) =>
                // Leaving the history drops its table params (page, filters).
                setView(value === "ao-vivo" ? null : (value as string), (params) => {
                  if (value !== "historico")
                    for (const key of [...params.keys()])
                      if (key === "page" || key === "size" || key === "sort" || key.startsWith("f.")) params.delete(key);
                })
              }
            >
              <TabsList>
                <TabsTrigger value="ao-vivo">
                  <Radio /> Ao vivo
                </TabsTrigger>
                <TabsTrigger value="historico">
                  <History /> Histórico
                </TabsTrigger>
                <TabsTrigger value="pagar-depois">
                  <HandCoins /> Pagar depois
                  {(owed?.count ?? 0) > 0 && (
                    <span className="rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground tabular-nums">
                      {owed!.count}
                    </span>
                  )}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          {canOperate && (
            <Link href={`/app/stores/${storeId}/pos`} className={buttonVariants()}>
              <Plus /> Novo pedido
            </Link>
          )}
        </div>
      </header>

      {canOperate && <PendingChargesBar storeId={storeId} onOpen={setResuming} />}

      {history ? (
        <OrderHistory storeId={storeId} onOpen={setOpenOrderId} />
      ) : payLater ? (
        <PayLaterList storeId={storeId} />
      ) : (
        <LiveBoard
          storeId={storeId}
          canOperate={canOperate}
          isManager={role === "manager"}
          showRecentDeliveries={role === "attendant"}
          // The order's detail (timeline, cancelling) is for managers.
          onOpen={role === "manager" ? setOpenOrderId : undefined}
        />
      )}

      <OrderDetailSheet
        storeId={storeId}
        orderId={role === "manager" ? openOrderId : null}
        canOperate={canOperate}
        onClose={() => setOpenOrderId(null)}
      />

      <PointChargeDialog
        storeId={storeId}
        order={resuming?.order ?? null}
        resume={resuming}
        onClose={() => setResuming(null)}
      />
    </div>
  );
}
