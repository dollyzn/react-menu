import { startTransition, useEffect, useState } from "react";
import { flushSync } from "react-dom";

/**
 * A text field whose value lives high up (the POS page's customer name and
 * phone) without that whole page rendering at every key: while focused the
 * field shows its own draft and hands each change up in a transition, which
 * React drops when the next key comes; leaving the field hands the last one
 * up at once, so a button tapped next (which blurs the field first) reads it.
 * A value set from outside meanwhile (the ticket emptied after a sale, a
 * customer filled in) replaces the draft, even while focused: the values this
 * field handed up are kept in order, and one that isn't among them came from
 * elsewhere. A reset that leaves the value as it was ("" again, while the
 * keys typed are still on their way up) can't be told from the value: the
 * owner changes `resetKey` then, and the draft goes. A page left while a
 * draft is still on its way up (a reload right after typing; on a slow phone
 * the page's render takes about a second) hands it up synchronously, so the
 * owner's effects (the POS saving its ticket) run before the page goes.
 */
export function useFieldDraft(value: string, commit: (value: string) => void, resetKey?: number) {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  /** Handed up and not seen back yet, oldest first (transitions keep the order, may skip some). */
  const [sent, setSent] = useState<string[]>([]);
  const [seen, setSeen] = useState(value);
  const [seenKey, setSeenKey] = useState(resetKey);

  if (resetKey !== seenKey) {
    setSeenKey(resetKey);
    setDraft(value);
    setSent([]);
  }

  if (value !== seen) {
    setSeen(value);
    const at = sent.indexOf(value);
    if (at === -1) {
      setDraft(value);
      setSent([]);
    } else {
      setSent(sent.slice(at + 1));
    }
  }
  if (!editing && draft !== value) setDraft(value);

  const pending = editing && draft !== value;
  useEffect(() => {
    if (!pending) return;
    const handUp = () => flushSync(() => commit(draft));
    window.addEventListener("pagehide", handUp);
    return () => window.removeEventListener("pagehide", handUp);
  }, [pending, draft, commit]);

  return {
    value: editing ? draft : value,
    /** Typed: shown at once, handed up when React has time. */
    change(next: string) {
      setDraft(next);
      setSent((list) => [...list, next]);
      startTransition(() => commit(next));
    },
    /** Set by the field's own controls (a suggestion, ✕), already handed up by them. */
    replace(next: string) {
      setDraft(next);
    },
    focus() {
      setDraft(value);
      setSent([]);
      setEditing(true);
    },
    blur() {
      setEditing(false);
      setSent([]);
      if (draft !== value) commit(draft);
    },
  };
}
