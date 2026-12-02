"use client";

import { useEffect, useRef } from "react";
import type { PointCharge } from "@react-menu/contracts";
import { baseApi } from "@/redux/api/baseApi";
import { useAppDispatch } from "@/redux/hooks";
import { orderTag, ordersTag } from "@/redux/features/order/orderApi";
import { partnerTag } from "@/redux/features/partner/partnerAreaApi";
import { chargesTag, useLazyGetPointChargeQuery, type PointArea } from "@/redux/features/point/pointApi";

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
  charge: PointCharge | null;
  onSettled: (charge: PointCharge) => void;
  onPaid?: () => void;
}) {
  const dispatch = useAppDispatch();
  const [follow] = useLazyGetPointChargeQuery();
  const polls = useRef(0);
  const settledRef = useRef(onSettled);
  useEffect(() => {
    settledRef.current = onSettled;
  });

  useEffect(() => {
    if (charge?.status !== "pending") return;
    const orderId = charge.order.id;
    const timer = setInterval(async () => {
      polls.current += 1;
      const result = await follow({
        storeId,
        area,
        orderId,
        paymentId: charge.id,
        check: polls.current % CHECK_EVERY === 0,
      });
      if (result.data && result.data.status !== "pending") {
        settledRef.current(result.data);
        dispatch(baseApi.util.invalidateTags([chargesTag(storeId, area)]));
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [area, charge?.id, charge?.order.id, charge?.status, dispatch, follow, storeId]);

  // Paid: the board and the order show it at once.
  const settled = charge?.status;
  const settledOrder = charge?.order.id;
  useEffect(() => {
    if (settled !== "approved" || !settledOrder) return;
    dispatch(
      baseApi.util.invalidateTags([
        ordersTag(storeId),
        orderTag(settledOrder),
        partnerTag(storeId, "orders"),
        partnerTag(storeId, "commission"),
      ])
    );
    onPaid?.();
  }, [dispatch, onPaid, settled, settledOrder, storeId]);

  return { restart: () => (polls.current = 0) };
}
