"use client";

import { useEffect, useRef, useState } from "react";
import type { ProductionBatch } from "@react-menu/contracts";
import { isKeyPress } from "@/lib/key-event";

/** Short beep when a new batch shows up (opt-in: browsers block audio until a tap). */
export function useNewBatchChime(batches: ProductionBatch[], enabled: boolean) {
  const known = useRef<Set<string> | null>(null);

  useEffect(() => {
    const keys = new Set(batches.flatMap((b) => b.units.map((u) => `${u.lineId}`)));
    const previous = known.current;
    known.current = keys;
    if (!enabled || !previous) return;
    if (![...keys].some((key) => !previous.has(key))) return;

    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.15, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.4);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.4);
    oscillator.onended = () => void context.close();
  }, [batches, enabled]);
}

/**
 * The space bar finishes the whole current batch (a keyboard by the stove,
 * a tablet's keyboard), unless a button or a field has the focus.
 */
export function useSpaceFinishes(
  current: ProductionBatch | undefined,
  saving: boolean,
  markDone: (batch: ProductionBatch, all: boolean) => Promise<unknown>
) {
  useEffect(() => {
    const onKey = (event: Event) => {
      const target = event.target as HTMLElement;
      if (!isKeyPress(event) || event.code !== "Space") return;
      if (!current || saving || target.closest("button, input, textarea")) return;
      event.preventDefault();
      // A failure is told by baseApi's toast.
      markDone(current, true).catch(() => undefined);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, markDone, saving]);
}

/** The kitchen screen in full screen, following the browser (Esc leaves it too). */
export function useFullscreen() {
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const toggleFullscreen = () =>
    document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen().catch(() => undefined);
  return { fullscreen, toggleFullscreen };
}
