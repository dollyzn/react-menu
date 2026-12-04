import type {
  AssistantEffort,
  AssistantFeedbackRating,
  AssistantProvider,
  AssistantRatingGroup,
  AssistantToolName,
} from "@react-menu/contracts";
import { FEEDBACK_REASONS, FEEDBACK_STATUS, usefulRate } from "@/lib/assistant-feedback";
import { TOOL_LABELS } from "@/lib/assistant";

/** How the review screen names what answered: models, modes, tools. */

const PROVIDERS: AssistantProvider[] = ["anthropic", "openai", "google"];

/** "openai:gpt-6.2-sol" → its provider (for the logo) and the model's id. */
export function modelParts(id: string) {
  const [provider, ...rest] = id.split(":");
  return {
    provider: PROVIDERS.includes(provider as AssistantProvider) ? (provider as AssistantProvider) : null,
    model: rest.join(":") || id,
  };
}

export const EFFORT_LABEL: Record<AssistantEffort, string> = { fast: "Rápido", deep: "Detalhado" };

export const RATING_LABEL: Record<AssistantFeedbackRating, string> = { up: "Útil", down: "Não ajudou" };

/** A tool as the steps name it ("Consultou as vendas"), or its id. */
export function toolLabel(name: string) {
  return TOOL_LABELS[name as AssistantToolName]?.done ?? name;
}

/** Groups with the most ratings first, then the least useful (what to look at). */
export function worstFirst(groups: AssistantRatingGroup[]) {
  return [...groups].sort(
    (a, b) => b.up + b.down - (a.up + a.down) || (usefulRate(a) ?? 1) - (usefulRate(b) ?? 1)
  );
}

export const ratingOptions = (["down", "up"] as const).map((value) => ({ value, label: RATING_LABEL[value] }));
export const statusOptions = (Object.keys(FEEDBACK_STATUS) as (keyof typeof FEEDBACK_STATUS)[]).map((value) => ({
  value,
  label: FEEDBACK_STATUS[value].label,
}));
export const reasonOptions = FEEDBACK_REASONS.map(({ value, label }) => ({ value, label }));
