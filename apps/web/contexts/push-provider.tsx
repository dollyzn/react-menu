"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { getMessaging, unregister } from "firebase/messaging";
import useDebouncedEffect from "@/hooks/use-debounced-effect";
import { getFirebaseApp, isPushConfigured } from "@/lib/firebase";
import { currentFid, enableWebPush, listenForFid, pushErrorMessage, webPushAvailable, withTimeout } from "@/lib/web-push";
import { useAppDispatch, useAppSelector } from "@/redux/hooks";
import { notificationApi } from "@/redux/features/notification/notificationApi";

/** This device's staff push: whether it works here, whether it's on, and the switch. */
export type PushContextValue = {
  isSupported: boolean;
  isSubscribed: boolean;
  loading: boolean;
  error: string | null;
  subscribe: () => Promise<void>;
  /** Also runs on logout: never hangs or throws. */
  unsubscribe: () => Promise<void>;
};

const PushContext = createContext<PushContextValue | null>(null);

/**
 * The panel's web push on this device (the bell's notifications on the
 * lock screen). The customer's "Avisar quando ficar pronto" uses the same
 * `lib/web-push` helpers, keyed by the order instead of the account.
 */
export function PushProvider({ children }: { children: ReactNode }) {
  const [isSupported, setIsSupported] = useState(false);
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dispatch = useAppDispatch();
  const isAuthenticated = useAppSelector((state) => state.auth.isAuthenticated);
  const signedIn = useRef(isAuthenticated);
  const stopListening = useRef<(() => void) | null>(null);
  const subscribing = useRef(false);

  useEffect(() => {
    signedIn.current = isAuthenticated;
  }, [isAuthenticated]);

  useEffect(() => () => stopListening.current?.(), []);

  /**
   * FCM may hand this browser a new installation ID (refresh, restore):
   * send it to the API so push keeps arriving. Only while signed in and
   * subscribed on this device.
   */
  function listenForNewInstallations() {
    if (stopListening.current) return;
    stopListening.current = listenForFid((fid) => {
      // While turning push on, subscribe() registers this FID itself.
      if (!signedIn.current || subscribing.current) return;
      void dispatch(notificationApi.endpoints.registerPush.initiate({ fid }))
        .unwrap()
        .then(() => setIsSubscribed(true))
        .catch(() => undefined);
    });
  }

  async function setup() {
    if (!isPushConfigured()) {
      setError("Notificações push não estão configuradas neste ambiente.");
      setIsSupported(false);
      return;
    }
    if (!(await webPushAvailable())) {
      setError("Seu navegador não suporta notificações push.");
      setIsSupported(false);
      return;
    }

    try {
      await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      setIsSupported(true);

      if (Notification.permission !== "granted") {
        setIsSubscribed(false);
        return;
      }

      const { registered } = await dispatch(
        notificationApi.endpoints.checkPush.initiate({ fid: await currentFid() })
      ).unwrap();
      setIsSubscribed(registered);
      if (registered) listenForNewInstallations();
    } catch {
      setError("Não foi possível preparar as notificações push.");
      setIsSupported(false);
    }
  }

  useDebouncedEffect(() => {
    // Checking the registration needs a session.
    if (isAuthenticated) void setup();
  }, [isAuthenticated]);

  async function subscribe() {
    if (!isSupported) return;

    // First thing in the tap: Safari only prompts during the user's gesture.
    const permission = await Notification.requestPermission();
    if (permission === "denied") {
      setError("Permissão negada. Ative nas configurações do navegador.");
      return;
    }
    if (permission !== "granted") return;

    setLoading(true);
    setError(null);
    subscribing.current = true;
    try {
      listenForNewInstallations();
      const fid = await enableWebPush();
      await dispatch(notificationApi.endpoints.registerPush.initiate({ fid })).unwrap();
      setIsSubscribed(true);
    } catch (error) {
      // Logged for support: the reasons are in the browser, not the API.
      console.warn("push subscribe failed", error);
      setError(pushErrorMessage(error));
    } finally {
      subscribing.current = false;
      setLoading(false);
    }
  }

  async function unsubscribe() {
    if (!isPushConfigured() || !isSubscribed) {
      setIsSubscribed(false);
      return;
    }

    setLoading(true);
    stopListening.current?.();
    stopListening.current = null;
    try {
      const fid = await currentFid();
      await dispatch(notificationApi.endpoints.unregisterPush.initiate({ fid })).unwrap();
      await withTimeout(unregister(getMessaging(getFirebaseApp())));
    } catch {
      // The server prunes installations FCM reports as unregistered.
    } finally {
      setIsSubscribed(false);
      setLoading(false);
    }
  }

  return (
    <PushContext.Provider value={{ isSupported, isSubscribed, subscribe, unsubscribe, loading, error }}>
      {children}
    </PushContext.Provider>
  );
}

export function usePush() {
  const context = useContext(PushContext);
  if (!context) throw new Error("usePush must be used within a PushProvider");
  return context;
}
