import vine from '@vinejs/vine'

const customerSearchValidator = vine.create(
  vine.object({
    search: vine.string().trim().maxLength(80).optional(),
  })
)

export { customerSearchValidator }

/** Starting the history sign-in on the public menu. */
export const customerLoginStartValidator = vine.create(
  vine.object({
    method: vine.enum(['message', 'code'] as const),
    phone: vine
      .string()
      .trim()
      .minLength(8)
      .maxLength(25)
      .optional()
      .requiredWhen('method', '=', 'code'),
  })
)

export const customerLoginClaimValidator = vine.create(
  vine.object({
    secret: vine.string().trim().minLength(20).maxLength(100),
    code: vine
      .string()
      .trim()
      .regex(/^\d{6}$/)
      .optional(),
  })
)
