/**
 * Whether a `keydown`/`keyup` heard on the window or the document is a real
 * key press. Autofill (Chrome, password managers) also fires events by those
 * names as plain `Event`s, without `key`, `code` or `getModifierState`: a
 * listener that reads them must skip those, or it throws on every autofill.
 * React's own `onKeyDown` is safe (it fills `key` in itself).
 */
export function isKeyPress(event: Event): event is KeyboardEvent {
  return event instanceof KeyboardEvent;
}
