import type { ChatStatus } from "ai";
import type { AssistantUIMessage } from "@/lib/assistant";
import { isToolPart } from "@/lib/assistant";

/** The store assistant's name, in every place it speaks or is named. */
export const ASSISTANT_NAME = "Pipo";

/** What Pipo's face shows: robot-heads' states. */
export type PipoMood = "idle" | "thinking" | "searching" | "listening" | "speaking" | "working" | "happy" | "error" | "sleeping";

/** How long a passing face lasts: a tool that failed, an answer that ended well. */
export const FLASH_MS: Partial<Record<PipoMood, number>> = { error: 2600, happy: 1800 };

/**
 * Tools run in a blink: their faces stay at least this long so they are
 * seen (what comes next waits, the happy face at the end too).
 */
export const HOLD_MS: Partial<Record<PipoMood, number>> = { working: 1600, searching: 1200 };

/** Pipo dozes off after this long with nothing going on (any touch wakes him). */
export const DOZE_MS = 45_000;

/** Tools that failed in a message (Pipo makes a face for each new one). */
export const failedTools = (message: AssistantUIMessage | undefined) =>
  message?.role === "assistant" ? message.parts.filter((part) => isToolPart(part) && part.state === "output-error").length : 0;

/** A change waits for the person's Aprovar/Recusar on its card. */
export const awaitingApproval = (message: AssistantUIMessage | undefined) =>
  message?.role === "assistant" && message.parts.some((part) => isToolPart(part) && part.state === "approval-requested");

/** An approved change being made: from the approval (the chat sends it) to its result. */
const changing = (message: AssistantUIMessage | undefined) =>
  message?.role === "assistant" &&
  message.parts.some(
    (part) =>
      isToolPart(part) &&
      "approval" in part &&
      part.approval?.approved === true &&
      (part.state === "approval-responded" || part.state === "input-available")
  );

/** The face while an answer streams in, from its newest part. */
function streamingMood(message: AssistantUIMessage | undefined): PipoMood {
  const part = message?.role === "assistant" ? message.parts.findLast((item) => item.type !== "step-start") : undefined;
  if (!part) return "thinking";
  if (part.type === "text") return "speaking";
  if (isToolPart(part)) {
    const running = part.state === "input-streaming" || part.state === "input-available" || part.state === "approval-responded";
    if (!running) return "thinking";
    // A change the person approved is being made; anything else reads the system.
    return "approval" in part && part.approval?.approved ? "working" : "searching";
  }
  return "thinking";
}

/**
 * Pipo's face for the chat as it stands, most telling first: a chat error;
 * a passing face (a tool that failed, the happy moment after an answer);
 * an approved change being made (working, also while the chat sends the
 * approval); the answer streaming in (thinking, searching the system,
 * speaking); the store out of messages for the day
 * (asleep); writing the next questions (thinking); a card waiting for an
 * answer or a message being written (listening); dozing; idle.
 */
export function pipoMood({
  status,
  message,
  error,
  flash,
  drafting,
  exhausted,
  suggesting,
  dozing,
}: {
  status: ChatStatus;
  /** The newest message of the conversation. */
  message: AssistantUIMessage | undefined;
  error: boolean;
  flash: PipoMood | null;
  /** The field has text that wasn't sent. */
  drafting: boolean;
  /** The store used all of today's messages. */
  exhausted: boolean;
  /** The next questions for the last answer are being written. */
  suggesting: boolean;
  dozing: boolean;
}): PipoMood {
  if (error) return "error";
  if (flash) return flash;
  const busy = status === "submitted" || status === "streaming";
  if (busy && changing(message)) return "working";
  if (status === "submitted") return "thinking";
  if (status === "streaming") return streamingMood(message);
  if (exhausted) return "sleeping";
  if (suggesting) return "thinking";
  if (awaitingApproval(message) || drafting) return "listening";
  return dozing ? "sleeping" : "idle";
}

/** How a mood reads for screen readers. */
export const PIPO_MOOD_LABELS: Record<PipoMood, string> = {
  idle: "esperando",
  thinking: "pensando",
  searching: "consultando o sistema",
  listening: "ouvindo",
  speaking: "respondendo",
  working: "fazendo a alteração",
  happy: "terminou",
  error: "algo deu errado",
  sleeping: "descansando",
};
