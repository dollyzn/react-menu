/** Where a rating is in the super users' review (assistant_feedback.status). */
const AssistantFeedbackStatus = {
  /** Nobody looked yet. */
  NEW: 'new',
  /** Someone is looking into it (a prompt or tool change). */
  REVIEWING: 'reviewing',
  /** Handled, or nothing to do. */
  RESOLVED: 'resolved',
} as const

type AssistantFeedbackStatus =
  (typeof AssistantFeedbackStatus)[keyof typeof AssistantFeedbackStatus]

export default AssistantFeedbackStatus
