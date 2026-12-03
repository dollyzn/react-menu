/**
 * "Perguntar ao Pipo" from anywhere in the panel: a chart, a list, the
 * morning brief. The header's assistant listens, opens the sheet and asks
 * the question in a new conversation (the page the person is on goes with
 * it, as with any message).
 */
type Listener = (question: string) => void;

const listeners = new Set<Listener>();

export function askPipo(question: string) {
  for (const listener of listeners) listener(question);
}

export function onPipoAsk(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
