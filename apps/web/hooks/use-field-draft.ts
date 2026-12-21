import { startTransition, useState } from "react";

/**
 * A text field whose value lives high up (the POS page's customer name and
 * phone) without that whole page rendering at every key: while focused the
 * field shows its own draft and hands each change up in a transition, which
 * React drops when the next key comes; leaving the field hands the last one
 * up at once, so a button tapped next (which blurs the field first) reads it.
 * Unfocused, the field shows the value it was given (a pick, "Limpar", a
 * restored ticket).
 */
export function useFieldDraft(value: string, commit: (value: string) => void) {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  if (!editing && draft !== value) setDraft(value);

  return {
    value: editing ? draft : value,
    /** Typed: shown at once, handed up when React has time. */
    change(next: string) {
      setDraft(next);
      startTransition(() => commit(next));
    },
    /** Set by the field's own controls (a suggestion, ✕), already handed up by them. */
    replace(next: string) {
      setDraft(next);
    },
    focus() {
      setDraft(value);
      setEditing(true);
    },
    blur() {
      setEditing(false);
      if (draft !== value) commit(draft);
    },
  };
}
