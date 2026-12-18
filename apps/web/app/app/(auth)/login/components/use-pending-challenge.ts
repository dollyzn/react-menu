"use client";

import { useEffect, useRef, useState } from "react";
import type { TwoFactorChallenge } from "@react-menu/contracts";
import { googleSignInRecentlyStarted, readDismissed, rememberDismissed } from "@/lib/pending-sign-in";
import {
  useLazyPendingTwoFactorQuery,
  useLazyTwoFactorChallengeQuery,
  useTwoFactorChallengeQuery,
} from "@/redux/features/auth/authApi";
import { getErrorMessage } from "@/utils/get-error-message";

const GOOGLE_CODE_FAILED = "Não foi possível continuar o login com o Google. Tente de novo.";

/**
 * The second step of the login page: the one the password opened, the one
 * Google left in this browser (after its popup, `?etapa=codigo`, or found by
 * asking), and why Google's couldn't go on.
 */
export function usePendingChallenge() {
  /** The password (or Google) passed: the second step is on screen. */
  const [challenge, setChallenge] = useState<TwoFactorChallenge | null>(null);
  const [loadChallenge] = useLazyTwoFactorChallengeQuery();
  const [codeError, setCodeError] = useState<string | null>(null);

  // After Google's popup: the API set the challenge cookie; ask what it is.
  const continueWithCode = async () => {
    setCodeError(null);
    const result = await loadChallenge();
    if (result.data) setChallenge(result.data.twoFactor);
    // Expired, cookie blocked, too many tries: say so instead of doing nothing.
    else setCodeError(getErrorMessage(result.error, GOOGLE_CODE_FAILED));
  };

  // Google without a popup comes back here with ?etapa=codigo (read once;
  // the server render has no window and nothing to show yet either way).
  const [cameFromGoogle] = useState(
    () => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("etapa") === "codigo"
  );
  const arrival = useTwoFactorChallengeQuery(undefined, { skip: !cameFromGoogle });
  const [arrivalDone, setArrivalDone] = useState(false);
  const current = challenge ?? (arrivalDone ? null : (arrival.data?.twoFactor ?? null));
  const shownCodeError =
    codeError ??
    (cameFromGoogle && !arrivalDone && arrival.isError ? getErrorMessage(arrival.error, GOOGLE_CODE_FAILED) : null);
  useEffect(() => {
    if (cameFromGoogle) window.history.replaceState(null, "", "/app/login");
  }, [cameFromGoogle]);

  // Google may finish where this page can't hear it: the installed app sends
  // it to a browser tab (the API is outside the app's scope) and reopens on
  // its start page, without ?etapa=codigo, while the code was already sent.
  // So after a Google start on this device the page asks by itself when it
  // opens and whenever it comes back (lib/pending-sign-in.ts). Not while a
  // code step is on screen, and one question at a time.
  const [findPending] = useLazyPendingTwoFactorQuery();
  const showing = useRef(false);
  useEffect(() => {
    showing.current = current !== null;
  }, [current]);
  useEffect(() => {
    let asking = false;
    const look = async () => {
      if (document.visibilityState !== "visible" || showing.current || asking) return;
      if (!googleSignInRecentlyStarted()) return;
      asking = true;
      try {
        const pending = (await findPending()).data?.twoFactor;
        if (pending && pending.expiresAt !== readDismissed()) setChallenge((shown) => shown ?? pending);
      } finally {
        asking = false;
      }
    };
    // Arriving with ?etapa=codigo the arrival query asks; later returns still look.
    if (!cameFromGoogle) void look();
    document.addEventListener("visibilitychange", look);
    window.addEventListener("pageshow", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("pageshow", look);
    };
  }, [cameFromGoogle, findPending]);

  /** "Voltar para o login": this step doesn't come back in this tab. */
  const dismiss = () => {
    if (current) rememberDismissed(current.expiresAt);
    setChallenge(null);
    setArrivalDone(true);
  };

  return { current, show: setChallenge, continueWithCode, shownCodeError, dismiss };
}
