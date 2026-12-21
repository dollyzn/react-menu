import type { KeyboardEvent } from "react";

/**
 * Enter on a field outside a form does nothing, and a phone's keyboard stays
 * open over the screen. These give it a job: the next field, or done (the
 * keyboard closes). Pair them with `enterKeyHint` ("next" / "done"), which
 * labels the key. Fields inside a `<form>` with a submit button don't need
 * them: Enter submits it.
 */

/** Enter itself (not the one that ends a composition, as in an IME). */
export const isEnter = (event: KeyboardEvent<HTMLElement>) => event.key === "Enter" && !event.nativeEvent.isComposing;

/** Enter closes the keyboard: the field is done. */
export function blurOnEnter(event: KeyboardEvent<HTMLInputElement>) {
  if (!isEnter(event)) return;
  event.preventDefault();
  event.currentTarget.blur();
}

/** Enter goes on to `next`: `onKeyDown={(event) => focusOnEnter(event, ref.current)}`. */
export function focusOnEnter(event: KeyboardEvent<HTMLInputElement>, next: HTMLElement | null) {
  if (!isEnter(event)) return;
  event.preventDefault();
  next?.focus();
}
