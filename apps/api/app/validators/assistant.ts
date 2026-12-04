import vine from '@vinejs/vine'
import AssistantFeedbackRating from '#enums/assistant_feedback_rating'
import AssistantFeedbackReason from '#enums/assistant_feedback_reason'
import AssistantFeedbackStatus from '#enums/assistant_feedback_status'

/**
 * `POST /stores/:id/assistant/chat`: the chat's id (created by the panel) and
 * its last message, as the AI SDK sends it. A person's message (text and up
 * to four photos) asks something new; the assistant's own message comes back
 * with the answers to the writes that waited for approval. Everything else in
 * the conversation is read from the database, never from the client.
 */
export const assistantChatValidator = vine.create(
  vine.object({
    id: vine.string().uuid(),
    effort: vine.enum(['fast', 'deep'] as const).optional(),
    /** One of the store's models ("openai:gpt-6.2-sol"); the default when left out. */
    model: vine.string().trim().maxLength(130).optional(),
    /** The panel screen the person is on ("Relatórios"), for context. */
    page: vine.string().trim().maxLength(60).optional(),
    message: vine.object({
      id: vine.string().trim().minLength(1).maxLength(100),
      role: vine.enum(['user', 'assistant'] as const),
      parts: vine.array(vine.any()).maxLength(200),
    }),
  })
)

/** `POST …/conversations/:id/suggestions`: the model the chat is using. */
export const assistantSuggestionsValidator = vine.create(
  vine.object({ model: vine.string().trim().maxLength(130).optional() })
)

export const MAX_TEXT = 4000
export const MAX_IMAGES = 4
/** Decoded bytes per photo (the panel resizes them first). */
export const MAX_IMAGE_BYTES = 3_500_000
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const

const PROVIDERS = ['anthropic', 'openai', 'google'] as const
const apiKey = () => vine.string().trim().minLength(10).maxLength(400).nullable().optional()

/**
 * `PUT /stores/:id/assistant-settings` (managers): keys per provider (null
 * removes one, left out keeps it), the chat's models and the default one.
 */
export const assistantSettingsValidator = vine.create(
  vine.object({
    keys: vine.object({ anthropic: apiKey(), openai: apiKey(), google: apiKey() }).optional(),
    models: vine
      .array(
        vine.object({
          provider: vine.enum(PROVIDERS),
          model: vine
            .string()
            .trim()
            .regex(/^[\w.:/-]+$/)
            .maxLength(100),
          name: vine.string().trim().minLength(1).maxLength(100),
          contextWindow: vine.number().withoutDecimals().positive().nullable(),
          pricing: vine
            .object({
              input: vine.number().min(0).max(10_000),
              cachedInput: vine.number().min(0).max(10_000),
              output: vine.number().min(0).max(10_000),
            })
            .nullable()
            .optional(),
        })
      )
      .maxLength(20)
      .optional(),
    defaultModel: vine.string().trim().maxLength(130).nullable().optional(),
  })
)

/** `POST /stores/:id/assistant-settings/models`: which provider, and a key not saved yet. */
export const assistantModelsValidator = vine.create(
  vine.object({
    provider: vine.enum(PROVIDERS),
    apiKey: vine.string().trim().minLength(10).maxLength(400).optional(),
  })
)

const feedbackReason = vine.enum(Object.values(AssistantFeedbackReason))

/** `PUT .../messages/:messageId/feedback`: 👍 or 👎 (with why). */
export const assistantFeedbackValidator = vine.create(
  vine.object({
    rating: vine.enum(Object.values(AssistantFeedbackRating)),
    reasons: vine.array(feedbackReason).maxLength(6).optional(),
    comment: vine.string().trim().maxLength(500).nullable().optional(),
  })
)

/** The UI message id of an answer (AI SDK ids: letters, digits, - and _). */
export const assistantMessageIdValidator = vine.create(
  vine
    .string()
    .trim()
    .maxLength(64)
    .regex(/^[\w-]+$/)
)

/** `?days=` of the insights and the admin's overview and usage. */
export const assistantPeriodValidator = vine.create(
  vine.object({
    days: vine.number().withoutDecimals().in([7, 30, 90]).optional(),
  })
)

/** The super users' list of ratings. */
export const assistantFeedbackListValidator = vine.create(
  vine.object({
    rating: vine.array(vine.enum(Object.values(AssistantFeedbackRating))).optional(),
    status: vine.array(vine.enum(Object.values(AssistantFeedbackStatus))).optional(),
    reasons: vine.array(feedbackReason).optional(),
    model: vine.array(vine.string().trim().maxLength(120)).maxLength(20).optional(),
    storeId: vine.string().uuid().optional(),
    search: vine.string().trim().maxLength(80).optional(),
    sort: vine.enum(['createdAt:desc', 'createdAt:asc']).optional(),
    page: vine.number().withoutDecimals().min(1).optional(),
    perPage: vine.number().withoutDecimals().min(1).max(100).optional(),
    facets: vine.boolean().optional(),
  })
)

/** A super user's review of a rating. */
export const assistantFeedbackReviewValidator = vine.create(
  vine.object({
    status: vine.enum(Object.values(AssistantFeedbackStatus)).optional(),
    reviewNote: vine.string().trim().maxLength(1000).nullable().optional(),
  })
)
