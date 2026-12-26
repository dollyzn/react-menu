"use client";

import { useCallback, useEffect, useRef } from "react";
import { randomId } from "@/lib/idempotency";

/** Marks the history entries the open layers pushed. */
const KEY = "backLayer";

/** How long a layer has to close after back before its entry comes back. */
const REFUSED_AFTER_MS = 150;

type Layer = { id: string; close: () => void };
/** A history entry a layer pushed; `live` until its layer closed another way. */
type Entry = { id: string; live: boolean };

/** The open layers by id. */
const layers = new Map<string, Layer>();
/** Layers back was pressed on, still on screen: they close, or refuse and stay. */
const deciding = new Set<string>();
/** Our entries above the page's own, in history order (the last is the newest). */
const entries: Entry[] = [];
/** Our own steps back, not seen yet: their popstate is ours, not the user's. */
let pendingBacks = 0;
/** Entries to push once those steps landed (going back is async). */
const waiting: (() => void)[] = [];
/** Navigations to do once no layer is open and our steps back landed. */
const afterClose: ((waited: boolean) => void)[] = [];
let listening = false;
let flushQueued = false;

function goBack(steps: number) {
  pendingBacks += 1;
  window.history.go(-steps);
}

/** No layer on screen and none of our steps back in flight. */
const allClosed = () => layers.size === 0 && deciding.size === 0 && pendingBacks === 0;

/** Runs what waited for the layers to close, when nothing of theirs is left to happen. */
function settle() {
  if (!allClosed() || afterClose.length === 0) return;
  const runs = afterClose.splice(0);
  // After every popstate listener: Next's own comes after ours and would
  // drop a navigation started here.
  window.setTimeout(() => runs.forEach((run) => run(true)));
}

/** Pushes the layer's entry, after our steps back in flight. */
function pushEntry(layer: Layer) {
  const push = () => {
    if (!layers.has(layer.id)) return;
    // Entries count only while they sit right under where we are: on another
    // page (a navigation with a drawer open left its entry behind, closed),
    // or on the page's own entry, the ones we knew are history now, and a
    // later `go(-n)` over them would leave this page.
    if (window.history.state?.[KEY] !== entries.at(-1)?.id) entries.length = 0;
    entries.push({ id: layer.id, live: true });
    window.history.pushState({ [KEY]: layer.id }, "");
  };
  if (pendingBacks > 0) waiting.push(push);
  else push();
}

/**
 * Layers closed by their own buttons in one render (the ticket and the payment
 * over it, after a sale) step back over all their entries at once: one
 * `go(-n)`, not a `back()` each (the second saw the first's entry still current
 * and skipped its own, leaving a step that did nothing). Only while our newest
 * entry is the current one: after a navigation (or a URL rewritten by
 * `replaceState(null, …)`) the entries stay, and a back that lands on one
 * steps over it then.
 */
function stepBack() {
  const top = entries.at(-1);
  if (!top || top.live || window.history.state?.[KEY] !== top.id) return;
  let steps = 0;
  while (entries.length && !entries.at(-1)!.live) {
    entries.pop();
    steps += 1;
  }
  goBack(steps);
}

function flush() {
  flushQueued = false;
  stepBack();
  settle();
}

function onPopState(event: PopStateEvent) {
  if (pendingBacks > 0) {
    pendingBacks -= 1;
    if (pendingBacks === 0) waiting.splice(0).forEach((push) => push());
    settle();
    return;
  }
  // Where the user landed: the page itself, or one of our entries. Only the
  // layers whose entries were left close (a forward or a jump elsewhere
  // closes nothing it shouldn't).
  const id: unknown = event.state?.[KEY];
  const at = typeof id === "string" ? entries.findIndex((entry) => entry.id === id) : -1;
  if (typeof id === "string" && at === -1) return; // an entry we no longer know
  const left = entries.splice(at + 1).reverse();
  for (const entry of left) {
    const layer = layers.get(entry.id);
    if (!entry.live || !layer) continue;
    layers.delete(layer.id);
    deciding.add(layer.id);
    layer.close();
    // Refused (busy, or a modal that only its buttons close): its entry comes
    // back, so the next back is still caught here instead of leaving the page.
    window.setTimeout(() => {
      if (!deciding.delete(layer.id)) return; // it closed
      layers.set(layer.id, layer);
      pushEntry(layer);
    }, REFUSED_AFTER_MS);
  }
  // Landed on entries of layers already closed by their buttons: past them too.
  let dead = 0;
  while (at - dead >= 0 && !entries[at - dead].live) dead += 1;
  if (dead > 0) {
    entries.splice(at - dead + 1);
    goBack(dead);
  }
}

/**
 * The phone's back button closes the drawer on top instead of leaving the
 * page, as people expect on Android. While `open`, the layer has a history
 * entry of its own (the same URL, Next's state copied by its pushState patch,
 * so the router doesn't move); back pops it and calls `close`. A layer that
 * stays open (busy, or `close` does nothing: a modal only its buttons close)
 * gets its entry back, so it blocks back instead of letting it close what is
 * under it. Closed any other way (its buttons, a swipe), it steps back over
 * its entry.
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
    layers.set(layer.id, layer);
    pushEntry(layer);

    return () => {
      deciding.delete(layer.id);
      // Not there: closed by back, its entry is gone already.
      if (layers.delete(layer.id)) {
        const entry = entries.find((item) => item.id === layer.id);
        if (entry) entry.live = false; // none: never pushed (still waiting)
      }
      if (!flushQueued) {
        flushQueued = true;
        queueMicrotask(flush);
      }
    };
  }, [open]);
}

/**
 * Navigates once the open drawers closed: `afterDrawers(() => router.push(…))`.
 * A drawer that closes steps back in the history, and Next drops a navigation
 * still loading when that happens: a `router.push` right after closing one
 * left the page where it was. With no drawer open (computers) it runs at once;
 * `waited` says it didn't (the page may have changed since); a page left
 * meanwhile doesn't navigate anymore.
 */
export function useAfterDrawers() {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  return useCallback((navigate: (waited: boolean) => void) => {
    if (allClosed()) return navigate(false);
    afterClose.push((waited) => {
      if (mounted.current) navigate(waited);
    });
  }, []);
}
