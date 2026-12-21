"use client";

import { useEffect, useRef } from "react";
import { randomId } from "@/lib/idempotency";

/** Marks the history entries the open layers pushed. */
const KEY = "backLayer";

type Layer = { id: string; close: () => void };

/** The open layers, the last one on top (a drawer opened from another). */
const layers: Layer[] = [];
/** Our own steps back over a layer closed by its buttons, not seen yet. */
let pendingBacks = 0;
/** Entries to push once those steps landed (history.back() is async). */
const waiting: (() => void)[] = [];
let listening = false;

function onPopState() {
  if (pendingBacks > 0) {
    pendingBacks -= 1;
    if (pendingBacks === 0) waiting.splice(0).forEach((push) => push());
    return;
  }
  // The phone's back (or the browser's): it left the top layer's entry.
  layers.pop()?.close();
}

/**
 * The phone's back button closes the drawer instead of leaving the page, as
 * people expect on Android. While `open`, the layer has a history entry of
 * its own (the same URL, Next's state copied by its pushState patch, so the
 * router doesn't move); back pops it and calls `close`. Closed any other way
 * (its buttons, a swipe), it steps back over that entry, unless the entry is
 * no longer the current one: a navigation from inside it, or a
 * `replaceState(null, …)` that changed the URL, keep it (one more back later
 * lands on the same page).
 */
export function useBackToClose(open: boolean, close: () => void) {
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  useEffect(() => {
    if (!open) return;
    if (!listening) {
      window.addEventListener("popstate", onPopState);
      listening = true;
    }
    const layer: Layer = { id: randomId(), close: () => closeRef.current() };
    layers.push(layer);
    const push = () => {
      if (layers.includes(layer)) window.history.pushState({ [KEY]: layer.id }, "");
    };
    if (pendingBacks > 0) waiting.push(push);
    else push();

    return () => {
      const index = layers.indexOf(layer);
      if (index === -1) return; // closed by back: its entry is gone already
      layers.splice(index, 1);
      if (window.history.state?.[KEY] === layer.id) {
        pendingBacks += 1;
        window.history.back();
      }
    };
  }, [open]);
}
