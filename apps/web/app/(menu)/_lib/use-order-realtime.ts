import { useEffect } from "react";
import type { OrderTrackingEvent } from "@react-menu/contracts";
import { getTransmit } from "@/lib/transmit";
import { baseApi } from "@/redux/api/baseApi";
import { publicOrderTag } from "@/redux/features/public/publicTags";
import { useAppDispatch } from "@/redux/hooks";

/** Realtime hint: reads the order again whenever the store updates it, and on coming back online. */
export function useOrderRealtime(token: string) {
  const dispatch = useAppDispatch();
  useEffect(() => {
    const transmit = getTransmit();
    const subscription = transmit.subscription(`orders/${token}`);
    const stop = subscription.onMessage<OrderTrackingEvent>(() =>
      dispatch(baseApi.util.invalidateTags([publicOrderTag(token)]))
    );
    subscription.create().catch(() => undefined);
    // Back online: the events missed meanwhile aren't replayed, so read it again.
    const refresh = () => dispatch(baseApi.util.invalidateTags([publicOrderTag(token)]));
    window.addEventListener("online", refresh);
    return () => {
      stop();
      window.removeEventListener("online", refresh);
      if (subscription.handlerCount === 0) void subscription.delete();
    };
  }, [dispatch, token]);
}
