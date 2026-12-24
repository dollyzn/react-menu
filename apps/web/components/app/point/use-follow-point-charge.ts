"use client";

import { useEffect, useRef } from "react";
import type { AnyPointCharge } from "@react-menu/contracts";
import { baseApi } from "@/redux/api/baseApi";
import { useAppDispatch } from "@/redux/hooks";
import { orderTag, ordersTag, payLaterTag } from "@/redux/features/order/orderTags";
import { partnerTag } from "@/redux/features/partner/partnerAreaApi";
import { chargesTag, useLazyGetPointChargeQuery, type PointArea } from "@/redux/features/point/pointApi";
import { isGoingBack, ordersOf } from "./charge-subject";

const POLL_MS = 2000;
/** Every this many polls, ask Mercado Pago too (the webhook may be slow or blocked). */
const CHECK_EVERY = 5;

/**
 * Follows a charge while it waits on the machine (every 2 s, Mercado Pago
 * every 10 s) and hands back how it ended. Once approved, the board, the
 * order and the partner's screens refetch and `onPaid` runs. `restart`
 * starts the count again for a new charge.
 */
export function useFollowPointCharge({
  storeId,
  area,
  charge,
  onSettled,
  onPaid,
}: {
  storeId: string;
  area: PointArea;
  charge: AnyPointCharge | null;
  onSettled: (charge: AnyPointCharge) => void;
  onPaid?: () => void;
}) {
  const dispatch = useAppDispatch();
  const [follow] = useLazyGetPointChargeQuery();
  const polls = useRef(0);
  // Read through refs: callers pass inline functions, which must not
  // restart the polling nor run "paid" again on every render.
  const settledRef = useRef(onSettled);
  const paidRef = useRef(onPaid);
  useEffect(() => {
    settledRef.current = onSettled;
    paidRef.current = onPaid;
  });

  useEffect(() => {
    if (charge?.status !== "pending") return;
    const orderId = charge.order?.id ?? null;
    // An answer arriving after this charge stopped being followed (cancelled,
    // tried again) must not replace the charge on screen.
    let stale = false;
    const timer = setInterval(async () => {
      polls.current += 1;
      const result = await follow({
        storeId,
        area,
        orderId,
        paymentId: charge.id,
        check: polls.current % CHECK_EVERY === 0,
      });
      if (stale || result.data?.id !== charge.id) return;
      if (result.data.status !== "pending") {
        settledRef.current(result.data);
        dispatch(baseApi.util.invalidateTags([chargesTag(storeId, area)]));
      }
    }, POLL_MS);
    return () => {
      stale = true;
      clearInterval(timer);
    };
  }, [area, charge?.id, charge?.order?.id, charge?.status, dispatch, follow, storeId]);

  // Paid: the board and the order show it at once, once per charge.
  const told = useRef<string | null>(null);
  const paid = charge?.status === "approved" && !isGoingBack(charge);
  const paidId = charge?.id;
  // A string, so the effect doesn't run again on every answer.
  const paidOrders = charge ? ordersOf(charge).join() : "";
  useEffect(() => {
    if (!paid || !paidId || told.current === paidId) return;
    told.current = paidId;
    dispatch(
      baseApi.util.invalidateTags([
        ordersTag(storeId),
        payLaterTag(storeId),
        ...paidOrders.split(",").map(orderTag),
        partnerTag(storeId, "orders"),
        partnerTag(storeId, "commission"),
      ])
    );
    paidRef.current?.();
  }, [dispatch, paid, paidId, paidOrders, storeId]);

  return { restart: () => (polls.current = 0) };
}
