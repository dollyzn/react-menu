"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react-sync";
import type { Order } from "@react-menu/contracts";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useGetOrdersQuery } from "@/redux/features/order/orderApi";
import { useGetStoreByIdQuery } from "@/redux/features/store/storeApi";
import { useNow } from "@/hooks/use-now";
import { cn } from "@/lib/utils";
import { OrderCard } from "./order-card";
import { FinishedOrders } from "./finished-orders";
import { RecentDeliveries, recentDeliveries } from "./recent-deliveries";

/** The board's three columns, in order. */
type BoardColumn = "received" | "preparing" | "ready";

/** `tab` is the short label for the phone tabs. */
const COLUMNS: { status: BoardColumn; title: string; tab: string; empty: string }[] = [
  { status: "received", title: "Na fila", tab: "Fila", empty: "Nenhum pedido esperando." },
  { status: "preparing", title: "Em preparo", tab: "Preparo", empty: "A cozinha está livre." },
  { status: "ready", title: "Prontos para retirada", tab: "Prontos", empty: "Nada para entregar." },
];

/**
 * Today's orders by where they are on the board:
 * - `awaitingPayment`: online orders waiting for the customer's Pix or card,
 *   listed above the columns;
 * - `columns`: "Na fila" starts with the POS orders held for the card
 *   machine ("Cozinha só depois do pagamento"; amber, the counter acts on
 *   them, next in line once paid), then the queue; preparing; ready;
 * - `completed` and `finished` (completed and cancelled) for the lists below;
 * - `kitchenMovedAt`: when the kitchen last moved an order (one being made
 *   or ready), so an order waiting its turn in a rush isn't "parado".
 */
export function groupBoard(orders: Order[]) {
  const by = (status: Order["status"]) => orders.filter((order) => order.status === status);
  const pending = by("pending_payment");
  const completed = by("completed");
  const moved = [...by("preparing"), ...by("ready")].map((order) => new Date(order.movedAt ?? order.createdAt).getTime());
  return {
    awaitingPayment: pending.filter((order) => order.channel === "online"),
    columns: {
      received: [...pending.filter((order) => order.channel !== "online"), ...by("received")],
      preparing: by("preparing"),
      ready: by("ready"),
    } satisfies Record<BoardColumn, Order[]>,
    completed,
    finished: [...completed, ...by("cancelled")],
    kitchenMovedAt: moved.length > 0 ? Math.max(...moved) : null,
  };
}

/** Today's board: queue, preparing and ready, updated live. */
export function LiveBoard({
  storeId,
  canOperate,
  isManager,
  showRecentDeliveries,
  onOpen,
}: {
  storeId: string;
  canOperate: boolean;
  isManager: boolean;
  /** Attendants' "Últimos entregues" (they don't get the day's finished list). */
  showRecentDeliveries: boolean;
  onOpen?: (orderId: string) => void;
}) {
  const { data: orders = [], isLoading } = useGetOrdersQuery({ storeId }, { pollingInterval: 30_000 });
  const { data: store } = useGetStoreByIdQuery(storeId);
  const now = useNow();
  const [mobileColumn, setMobileColumn] = useState<BoardColumn>("received");

  const board = useMemo(() => groupBoard(orders), [orders]);
  const { awaitingPayment, finished } = board;
  const columnOrders = (status: BoardColumn) => board.columns[status];
  const recent = useMemo(
    () => (showRecentDeliveries ? recentDeliveries(board.completed) : []),
    [showRecentDeliveries, board]
  );

  return (
    <>
      {awaitingPayment.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed px-3 py-2 text-sm text-muted-foreground">
          {awaitingPayment.length} pedido(s) online aguardando a confirmação do pagamento:
          {awaitingPayment.map((order) =>
            onOpen ? (
              <button
                key={order.id}
                type="button"
                onClick={() => onOpen(order.id)}
                className="rounded-full border bg-card px-2 py-0.5 font-semibold text-foreground tabular-nums hover:bg-muted"
              >
                #{order.number}
              </button>
            ) : (
              <span key={order.id} className="rounded-full border bg-card px-2 py-0.5 font-semibold text-foreground tabular-nums">
                #{order.number}
              </span>
            )
          )}
        </div>
      )}

      <Tabs value={mobileColumn} onValueChange={(v) => setMobileColumn(v as BoardColumn)} className="md:hidden">
        <TabsList className="grid w-full grid-cols-3">
          {COLUMNS.map((column) => (
            <TabsTrigger key={column.status} value={column.status}>
              {column.tab} ({columnOrders(column.status).length})
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <div className="grid gap-4 md:grid-cols-3">
        {COLUMNS.map((column) => {
          const list = columnOrders(column.status);
          return (
            <section
              key={column.status}
              aria-label={column.title}
              className={cn("flex flex-col gap-3", mobileColumn !== column.status && "max-md:hidden")}
            >
              <h2 className="flex items-center justify-between text-sm font-semibold tracking-wider text-muted-foreground uppercase">
                {column.title}
                <span className="rounded-full bg-muted px-2 py-0.5 tabular-nums">{list.length}</span>
              </h2>
              {isLoading ? (
                <Skeleton className="h-40 rounded-2xl" />
              ) : list.length === 0 ? (
                <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">{column.empty}</p>
              ) : (
                <AnimatePresence initial={false}>
                  {list.map((order) => (
                    <OrderCard
                      key={order.id}
                      order={order}
                      storeId={storeId}
                      now={now}
                      etaMinutes={store?.pickupEtaMinutes ?? 20}
                      stalledAfterMinutes={store?.stalledAfterMinutes ?? null}
                      kitchenMovedAt={board.kitchenMovedAt}
                      canOperate={canOperate}
                      onOpen={onOpen}
                    />
                  ))}
                </AnimatePresence>
              )}
            </section>
          );
        })}
      </div>

      {/* Follows the columns as delivered cards leave them, instead of jumping up. */}
      <AnimatePresence initial={false}>
        {isManager && finished.length > 0 && (
          <motion.div
            key="finished"
            layout="position"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ layout: { type: "spring", bounce: 0, duration: 0.35 } }}
          >
            <FinishedOrders orders={finished} onOpen={(orderId) => onOpen?.(orderId)} />
          </motion.div>
        )}
        {recent.length > 0 && (
          <motion.div
            key="recent"
            layout="position"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ layout: { type: "spring", bounce: 0, duration: 0.35 } }}
          >
            <RecentDeliveries orders={recent} />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
