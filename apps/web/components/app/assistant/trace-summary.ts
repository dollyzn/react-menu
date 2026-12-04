import type { AssistantPart, AssistantToolPart } from "@/lib/assistant";

/** A step of a turn: a thought or a tool call. */
export type StepPart = (AssistantPart & { type: "reasoning" }) | AssistantToolPart;

/** "4s", "1min 12s". */
export const seconds = (ms: number) => {
  const total = Math.max(1, Math.round(ms / 1000));
  return total < 60 ? `${total}s` : `${Math.floor(total / 60)}min ${total % 60}s`;
};

/**
 * The summary line of a turn's steps ("Pensando", "Pensou por 4s · 3 passos").
 * `active`: the reply streams and nothing came after these steps, so it is
 * still thinking even in the gap between one step and the next. A write
 * waiting for approval isn't thinking: the card below asks.
 */
export function traceSummary(steps: StepPart[], active: boolean, timeOf: (part: StepPart) => number | undefined) {
  const thoughts = steps.filter((part) => part.type === "reasoning").length;
  const waiting = steps.some((part) => part.type !== "reasoning" && part.state === "approval-requested");
  const running = active && !waiting;
  const thinkingMs = steps.reduce((sum, part) => sum + (part.type === "reasoning" ? (timeOf(part) ?? 0) : 0), 0);
  const count = `${steps.length} ${steps.length === 1 ? "passo" : "passos"}`;
  return {
    /** With thoughts there is a summary line; tool calls alone show by themselves. */
    summary: thoughts > 0,
    running,
    /** Open by itself while it runs or a card waits; the person's click wins. */
    openByDefault: running || waiting,
    title: running ? "Pensando" : thinkingMs > 0 ? `Pensou por ${seconds(thinkingMs)}` : `Pensou em ${count}`,
    /** "3 passos", beside a timed title. */
    detail: !running && thinkingMs > 0 ? count : null,
  };
}
