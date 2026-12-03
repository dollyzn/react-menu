"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatStatus } from "ai";
import type { AssistantUIMessage } from "@/lib/assistant";
import { awaitingApproval, DOZE_MS, failedTools, FLASH_MS, HOLD_MS, pipoMood, type PipoMood } from "@/lib/pipo";

type Flash = { mood: PipoMood; id: number };

/**
 * Pipo's face for a conversation (`pipoMood`), with what only time can
 * tell: a passing face for each tool that fails and for the end of a good
 * answer, and a doze after a while with nothing going on. `wake`
 * goes on the chat's pointer and keys: Pipo wakes up when someone's there.
 */
export function usePipoMood({
  status,
  message,
  error,
  drafting,
  exhausted,
  suggesting,
  answered,
  stopped,
}: {
  status: ChatStatus;
  message: AssistantUIMessage | undefined;
  error: boolean;
  drafting: boolean;
  exhausted: boolean;
  suggesting: boolean;
  /** Answers that ended well so far: each new one is a moment of happy face. */
  answered: number;
  /** Answers the person stopped so far. */
  stopped: number;
}) {
  const [flash, setFlash] = useState<Flash | null>(null);

  // A new failed tool in the answer: the error face, for a moment (the answer goes on).
  const failed = failedTools(message);
  const [seenFailed, setSeenFailed] = useState(failed);
  if (failed !== seenFailed) {
    setSeenFailed(failed);
    if (failed > seenFailed) setFlash({ mood: "error", id: -failed });
  }

  const [seenAnswered, setSeenAnswered] = useState(answered);
  if (answered !== seenAnswered) {
    setSeenAnswered(answered);
    setFlash({ mood: "happy", id: answered });
  }

  // A tool shows its face long enough to be seen (reading the system, making
  // a change); the happy face at the end waits for it (a failed tool's
  // face doesn't). A read right after a change doesn't cut the change short.
  const live = pipoMood({ status, message, error, flash: null, drafting, exhausted, suggesting, dozing: false });
  const [hold, setHold] = useState<Flash | null>(null);
  const [holds, setHolds] = useState(0);
  // Held from the moment he takes the face, once: a long read isn't held again after it ends.
  const [lastLive, setLastLive] = useState(live);
  if (live !== lastLive) {
    setLastLive(live);
    if (HOLD_MS[live] && hold?.mood !== "working") {
      setHolds(holds + 1);
      setHold({ mood: live, id: holds + 1 });
    }
  }
  // Reading ends at once when the person has something to do or stopped it:
  // a change's card waiting (its input streamed in looked like a read).
  const [seenStopped, setSeenStopped] = useState(stopped);
  const stoppedNow = stopped !== seenStopped;
  if (stoppedNow) setSeenStopped(stopped);
  if (hold?.mood === "searching" && (stoppedNow || (status === "ready" && awaitingApproval(message)))) setHold(null);
  useEffect(() => {
    if (!hold) return;
    const timer = setTimeout(() => setHold((current) => (current?.id === hold.id ? null : current)), HOLD_MS[hold.mood]);
    return () => clearTimeout(timer);
  }, [hold]);

  useEffect(() => {
    if (!flash || (hold && flash.mood !== "error")) return;
    const timer = setTimeout(() => setFlash((current) => (current?.id === flash.id ? null : current)), FLASH_MS[flash.mood] ?? 2000);
    return () => clearTimeout(timer);
  }, [flash, hold]);

  const [dozing, setDozing] = useState(false);
  // An answer on its way (sent after an approval too) wakes him for good.
  if (dozing && (status === "submitted" || status === "streaming")) setDozing(false);
  const [activity, setActivity] = useState(0);
  const lastWake = useRef(0);
  const wake = useCallback(() => {
    setDozing(false);
    // Pointer moves come in dozens a second: the timer restarts at most every 2 s.
    const now = performance.now();
    if (now - lastWake.current < 2000) return;
    lastWake.current = now;
    setActivity((value) => value + 1);
  }, []);

  const passing = flash?.mood === "error" ? "error" : (hold?.mood ?? flash?.mood ?? null);
  const mood = pipoMood({ status, message, error, flash: passing, drafting, exhausted, suggesting, dozing });
  const awakeIdle = mood === "idle";
  useEffect(() => {
    if (!awakeIdle) return;
    const timer = setTimeout(() => setDozing(true), DOZE_MS);
    return () => clearTimeout(timer);
  }, [awakeIdle, activity]);

  return { mood, wake };
}
