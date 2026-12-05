import type { AssistantEffort, AssistantMessageMetadata, AssistantTokens } from './assistant.ts';

/**
 * 👍/👎 on Pipo's answers and who uses Pipo the most.
 *
 * - The person rates their own answers:
 *   `PUT|DELETE /stores/:id/assistant/conversations/:cid/messages/:mid/feedback`.
 * - Managers see the store's totals and usage per person:
 *   `GET /stores/:id/assistant-insights`.
 * - Super users review every rating, the answer included, and see usage
 *   across stores: `/admin/assistant/*`.
 *
 * The answer is kept (a snapshot) for 180 days, and dropped at once when the
 * person deletes the conversation; the rating and its numbers stay.
 */

export type AssistantFeedbackRating = 'up' | 'down';

/** Why a 👎: any of these. */
export type AssistantFeedbackReason =
  | 'wrong_number'
  | 'misunderstood'
  | 'didnt_do'
  | 'confusing'
  | 'slow'
  | 'other';

/** The super users' review. */
export type AssistantFeedbackStatus = 'new' | 'reviewing' | 'resolved';

/** `PUT .../feedback`: a 👍 sends no reasons; sending again replaces it. */
export interface AssistantFeedbackInput {
  rating: AssistantFeedbackRating;
  reasons?: AssistantFeedbackReason[];
  comment?: string | null;
}

/** The person's own rating of an answer (in the conversation's detail, by message id). */
export interface AssistantMessageFeedback {
  rating: AssistantFeedbackRating;
  reasons: AssistantFeedbackReason[];
  comment: string | null;
}

/** The question and the answer as the person saw them. */
export interface AssistantFeedbackSnapshot {
  /** The person's message (its text; without the context block the model reads). */
  question: string | null;
  /** Whether the question carried photos (not kept). */
  questionFiles: number;
  /** The answer's UI parts (files without their data; long tool outputs cut). */
  answer: unknown[];
  metadata: AssistantMessageMetadata | null;
}

/** 👍 and 👎 of a period or a group. */
export interface AssistantRatingCount {
  up: number;
  down: number;
}

/** A group of ratings (a model, a tool, a screen, a prompt version...). */
export interface AssistantRatingGroup extends AssistantRatingCount {
  key: string;
}

export interface AssistantReasonCount {
  reason: AssistantFeedbackReason;
  count: number;
}

export interface AssistantPersonRef {
  id: string;
  name: string | null;
  email: string;
  avatarUrl: string | null;
}

/** One person's use of Pipo in a period. */
export interface AssistantPersonUsage {
  /** null: the account was deleted. */
  user: AssistantPersonRef | null;
  /** New questions (what the daily limit counts). */
  questions: number;
  /** Every model call: questions, approvals and follow-up suggestions. */
  requests: number;
  tokens: AssistantTokens;
  /** US$ estimated (null without a price for any of the models used). */
  cost: number | null;
  /** Last request (a question, an approval, the follow-ups), ISO; null when unknown. */
  lastUsedAt: string | null;
}

/**
 * `GET /stores/:id/assistant-insights?days=30` (managers): how useful Pipo
 * was in the store (totals only, never the answers) and who uses it most.
 */
export interface AssistantInsights {
  days: number;
  current: AssistantRatingCount;
  /** The same number of days before. */
  previous: AssistantRatingCount;
  /** Answers given in the period (questions): how many got a rating. */
  answers: number;
  reasons: AssistantReasonCount[];
  people: AssistantPersonUsage[];
}

/** `GET /admin/assistant/overview?days=30` (super users). */
export interface AssistantAdminOverview {
  days: number;
  current: AssistantRatingCount;
  previous: AssistantRatingCount;
  answers: number;
  /** 👎 nobody reviewed yet (any period). */
  pending: number;
  daily: ({ date: string } & AssistantRatingCount)[];
  reasons: AssistantReasonCount[];
  byModel: AssistantRatingGroup[];
  byEffort: AssistantRatingGroup[];
  byTool: AssistantRatingGroup[];
  byPage: AssistantRatingGroup[];
  byPromptVersion: AssistantRatingGroup[];
  /** The version of Pipo's instructions answering now. */
  promptVersion: string;
}

/** A row of `GET /admin/assistant/feedback` (paginated, with facets). */
export interface AssistantFeedbackRow {
  id: string;
  rating: AssistantFeedbackRating;
  reasons: AssistantFeedbackReason[];
  comment: string | null;
  status: AssistantFeedbackStatus;
  model: string | null;
  effort: AssistantEffort | null;
  page: string | null;
  promptVersion: string | null;
  tools: string[];
  /** The question, cut to 200 characters (null once the snapshot is gone). */
  question: string | null;
  hasSnapshot: boolean;
  store: { id: string; name: string; slug: string };
  user: AssistantPersonRef | null;
  createdAt: string;
  reviewedAt: string | null;
}

/** `GET /admin/assistant/feedback/:id`. */
export interface AssistantFeedbackDetail extends AssistantFeedbackRow {
  snapshot: AssistantFeedbackSnapshot | null;
  /** When the snapshot is dropped (null when it already was). */
  snapshotExpiresAt: string | null;
  reviewNote: string | null;
  reviewedBy: { id: string; name: string | null } | null;
}

/** `PATCH /admin/assistant/feedback/:id`. */
export interface AssistantFeedbackReviewInput {
  status?: AssistantFeedbackStatus;
  reviewNote?: string | null;
}

/** `GET /admin/assistant/usage?days=30` (super users): every store. */
export interface AssistantAdminUsage {
  days: number;
  total: { questions: number; requests: number; tokens: AssistantTokens; cost: number; partial: boolean };
  daily: { date: string; questions: number; cost: number }[];
  stores: {
    store: { id: string; name: string; slug: string };
    questions: number;
    requests: number;
    tokens: AssistantTokens;
    cost: number | null;
    people: number;
  }[];
  people: (AssistantPersonUsage & { stores: { id: string; name: string }[] })[];
}
