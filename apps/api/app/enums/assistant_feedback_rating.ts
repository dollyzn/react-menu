/** 👍 or 👎 on one of Pipo's answers (assistant_feedback.rating). */
const AssistantFeedbackRating = {
  UP: 'up',
  DOWN: 'down',
} as const

type AssistantFeedbackRating =
  (typeof AssistantFeedbackRating)[keyof typeof AssistantFeedbackRating]

export default AssistantFeedbackRating
