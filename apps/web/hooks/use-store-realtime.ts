"use client";

import { useEffect } from "react";
import { useAppDispatch } from "@/redux/hooks";
import { baseApi } from "@/redux/api/baseApi";
import { kitchenTag, orderTag, ordersTag, payLaterTag } from "@/redux/features/order/orderTags";
import { getTransmit } from "@/lib/transmit";
import type { StoreEvent } from "@/types/realtime";
import { publicMenuTag } from "@/redux/features/catalog/catalogTags";
import { ingredientsTag } from "@/redux/features/inventory/inventoryTags";
import { conversationTag, conversationsTag } from "@/redux/features/conversations/conversationTags";
import { storeTag } from "@/redux/features/store/storeTags";

/**
 * Keeps the store's cached data fresh from server-sent events. Events are
 * hints to refetch, never data to trust on their own: anything missed while
 * disconnected is recovered by refetching on reconnect.
 */
export function useStoreRealtime(storeId: string) {
  const dispatch = useAppDispatch();

  useEffect(() => {
    const transmit = getTransmit();
    const subscription = transmit.subscription(`stores/${storeId}`);

    // The menu as the panel sees it (availability, "Restam N") and the stock list.
    const menuTags = [publicMenuTag, ingredientsTag(storeId)];
    // "Pagar depois" (managers): the summary is cheap, the list is read only
    // while its tab is open; an order paid, marked or cancelled elsewhere changes them.
    // Back after a gap: anything missed is read again, the menu included.
    const refresh = () =>
      dispatch(
        baseApi.util.invalidateTags([
          storeTag(storeId),
          ordersTag(storeId),
          payLaterTag(storeId),
          kitchenTag(storeId),
          // The inbox and the open conversation (tagged by its id).
          "Conversation",
          ...menuTags,
        ])
      );

    const stopListening = subscription.onMessage<StoreEvent>((event) => {
      if (event.type === "store.status_changed") refresh();
      // Sold out by hand, a stock count, a recipe: what can be sold changed.
      // Not the panel's catalog lists: an open bulk edit must still catch a
      // row changed meanwhile (409 E_STALE_ROWS), not have it swapped under it.
      else if (event.type === "stock.changed" || event.type === "menu.changed")
        dispatch(baseApi.util.invalidateTags(menuTags));
      // WhatsApp (ADR 0030): the inbox and the open conversation read again.
      else if (event.type === "conversation.changed")
        dispatch(
          baseApi.util.invalidateTags([conversationsTag(storeId), conversationTag(event.conversationId)])
        );
      else
        dispatch(
          baseApi.util.invalidateTags([
            ordersTag(storeId),
            // The order itself (its detail, open or cached): a cancellation asked, a payment.
            orderTag(event.orderId),
            kitchenTag(storeId),
            payLaterTag(storeId),
            // Stock moves when an order is placed, gets items or is
            // cancelled; not on every kitchen tap, payment or hand-over.
            ...(event.type === "order.created" || event.status === "received" || event.status === "cancelled"
              ? menuTags
              : []),
          ])
        );
    });

    subscription.create().catch(() => {
      // Not authorized or offline: the page still works over plain HTTP.
    });

    let missedEvents = false;
    const onDisconnected = () => {
      missedEvents = true;
    };
    const onConnected = () => {
      if (!missedEvents) return;
      missedEvents = false;
      refresh();
    };

    transmit.on("disconnected", onDisconnected);
    transmit.on("connected", onConnected);
    // The event stream often doesn't notice a network drop (no "disconnected"),
    // so the board would wait for its 30 s poll: catch up as soon as the
    // device is back online.
    window.addEventListener("online", refresh);

    return () => {
      stopListening();
      transmit.off("disconnected", onDisconnected);
      transmit.off("connected", onConnected);
      window.removeEventListener("online", refresh);
      if (subscription.handlerCount === 0) void subscription.delete();
    };
  }, [storeId, dispatch]);
}
