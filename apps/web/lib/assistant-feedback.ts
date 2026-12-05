import {
  CircleSlash,
  Hash,
  type LucideIcon,
  MessageCircleQuestion,
  MoreHorizontal,
  Snail,
  TextQuote,
} from "lucide-react";
import type {
  AssistantFeedbackReason,
  AssistantFeedbackStatus,
  AssistantRatingCount,
} from "@react-menu/contracts";

/**
 * 👍/👎 on Pipo's answers: the reasons, the review's statuses and the
 * numbers the panel shows (the store's insights, the admin's screens).
 */

/** Days the question and the answer stay with a rating (the API drops them after). */
export const FEEDBACK_RETENTION_DAYS = 180;

export const FEEDBACK_REASONS: { value: AssistantFeedbackReason; label: string; icon: LucideIcon }[] = [
  { value: "wrong_number", label: "Número errado", icon: Hash },
  { value: "misunderstood", label: "Não entendeu", icon: MessageCircleQuestion },
  { value: "didnt_do", label: "Não fez o que pedi", icon: CircleSlash },
  { value: "confusing", label: "Confusa ou longa", icon: TextQuote },
  { value: "slow", label: "Demorou", icon: Snail },
  { value: "other", label: "Outro motivo", icon: MoreHorizontal },
];

export const REASON_LABEL = Object.fromEntries(FEEDBACK_REASONS.map((reason) => [reason.value, reason.label])) as Record<
  AssistantFeedbackReason,
  string
>;

/** The review's statuses, with the status color tokens. */
export const FEEDBACK_STATUS: Record<AssistantFeedbackStatus, { label: string; tone: string }> = {
  new: { label: "Nova", tone: "bg-warning/15 text-warning-foreground dark:text-warning" },
  reviewing: { label: "Em análise", tone: "bg-primary/10 text-primary" },
  resolved: { label: "Resolvida", tone: "bg-success/10 text-success" },
};

/** Share of 👍 among the ratings (null without any). */
export function usefulRate({ up, down }: AssistantRatingCount) {
  return up + down > 0 ? up / (up + down) : null;
}

/** Share of the answers that got a rating (null without answers). */
export function ratedShare(count: AssistantRatingCount, answers: number) {
  return answers > 0 ? Math.min(1, (count.up + count.down) / answers) : null;
}

/** The change of the useful share, in percentage points (null when either side has no ratings). */
export function usefulChange(current: AssistantRatingCount, previous: AssistantRatingCount) {
  const now = usefulRate(current);
  const before = usefulRate(previous);
  return now === null || before === null ? null : Math.round((now - before) * 100);
}

/** "US$ 1,23" (four decimals under a dollar), or "—" without a price. */
export function formatUsd(value: number | null) {
  if (value === null) return "—";
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: value < 1 ? 4 : 2,
  });
}

/** "1,2 mi", "35 mil", "820" tokens. */
export function formatTokens(value: number) {
  return new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}
