/** Why an answer got a 👎 (assistant_feedback.reasons; any of them). */
const AssistantFeedbackReason = {
  /** A number (sales, stock, a price) was wrong. */
  WRONG_NUMBER: 'wrong_number',
  /** Answered something else than what was asked. */
  MISUNDERSTOOD: 'misunderstood',
  /** Said it would do something, or could, and didn't. */
  DIDNT_DO: 'didnt_do',
  /** Long, confusing or hard to follow. */
  CONFUSING: 'confusing',
  /** Took too long. */
  SLOW: 'slow',
  OTHER: 'other',
} as const

type AssistantFeedbackReason =
  (typeof AssistantFeedbackReason)[keyof typeof AssistantFeedbackReason]

export default AssistantFeedbackReason
