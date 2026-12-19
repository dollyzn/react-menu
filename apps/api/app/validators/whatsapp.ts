import vine from '@vinejs/vine'

/** Graph ids are numeric strings. */
const graphId = vine
  .string()
  .trim()
  .regex(/^\d{1,40}$/)

/** Embedded Signup finished in the browser (ADR 0025). */
export const whatsappConnectValidator = vine.create(
  vine.object({
    code: vine.string().trim().minLength(10).maxLength(1024),
    /** Left out when Meta's window message didn't reach the page: found from the token. */
    wabaId: graphId.clone().optional().requiredIfExists('phoneNumberId'),
    /** Left out by a WhatsApp Business app onboarding (only the WABA): its only number. */
    phoneNumberId: graphId.clone().optional(),
    businessId: graphId.clone().optional(),
    /** FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING: a WhatsApp Business app number. */
    coexistence: vine.boolean().optional(),
  })
)

/** Development fake (WHATSAPP_FAKE): connects without Meta's flow. */
export const whatsappFakeConnectValidator = vine.create(vine.object({ fake: vine.literal(true) }))

export const whatsappSettingsValidator = vine.create(
  vine.object({
    notifyOrders: vine.boolean().optional(),
    customerLogin: vine.boolean().optional(),
    /** The attendant (ADR 0030): on, with the AI, and which of the store's models (null: its default). */
    attendantEnabled: vine.boolean().optional(),
    attendantAi: vine.boolean().optional(),
    attendantModel: vine.string().trim().maxLength(200).nullable().optional(),
    /** Per order notice: on or off (preparing, ready, completed, cancelled). */
    notices: vine
      .object({
        preparing: vine.boolean().optional(),
        ready: vine.boolean().optional(),
        completed: vine.boolean().optional(),
        cancelled: vine.boolean().optional(),
      })
      .optional(),
  })
)

/** GET /stores/:id/conversations: `?human=1` lists only those a person has now. */
export const conversationListValidator = vine.create(
  vine.object({
    /** Legacy `?human=1`: the same as `filter=human`. */
    human: vine.boolean().optional(),
    filter: vine.enum(['all', 'human', 'unread', 'archived'] as const).optional(),
    search: vine.string().trim().maxLength(80).optional(),
  })
)

/** A message of the conversation as the panel names it: `in-<n>` or `out-<uuid>`. */
const QUOTED = /^(in-\d{1,18}|out-[0-9a-f-]{36})$/

/** A person answers in a conversation: a text, or the menu's card. */
export const conversationReplyValidator = vine.create(
  vine.object({
    text: vine
      .string()
      .trim()
      .minLength(1)
      .maxLength(4000)
      .optional()
      .requiredWhen('menu', '!=', true),
    menu: vine.boolean().optional(),
    /** The message it answers (WhatsApp's quote): its id in the panel. */
    replyTo: vine.string().regex(QUOTED).optional(),
  })
)

/** POST /conversations/:id/copilot: `refresh` reads it again even with nothing new. */
/** Archive: the customer's last message the panel showed (ISO), so a newer one keeps it. */
export const conversationArchiveValidator = vine.create(
  vine.object({ seenUpTo: vine.string().trim().maxLength(40).optional() })
)

export const conversationCopilotValidator = vine.create(
  vine.object({ refresh: vine.boolean().optional() })
)

/** GET /conversations/:id/media/:messageId */
export const conversationMediaValidator = vine.create(
  vine.object({ messageId: vine.number().withoutDecimals().positive() })
)

/**
 * POST /conversations/:id/attachments: a photo (JPEG/PNG, 5 MB) or a
 * document (10 MB) with an optional caption; the service checks the size
 * by kind and takes the type from the extension.
 */
export const conversationAttachmentValidator = vine.create(
  vine.object({
    file: vine.file({
      size: '10mb',
      extnames: ['jpg', 'jpeg', 'png', 'pdf', 'txt', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'],
    }),
    caption: vine.string().trim().maxLength(1024).optional(),
    replyTo: vine.string().regex(QUOTED).optional(),
  })
)
