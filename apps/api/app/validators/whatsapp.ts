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
    /** Per order notice: on or off (received, preparing, ready, completed, cancelled). */
    notices: vine
      .object({
        received: vine.boolean().optional(),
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
  vine.object({ human: vine.boolean().optional() })
)
