import vine from '@vinejs/vine'

/** Firebase Installation IDs are short URL-safe base64 strings. */
const pushRegistrationValidator = vine.create(
  vine.object({
    fid: vine
      .string()
      .maxLength(255)
      .regex(/^[A-Za-z0-9_-]+$/),
  })
)

export { pushRegistrationValidator }

/**
 * A platform announcement. The link is a path inside the app ("/app/…"):
 * the bell and push open it in the panel, never another site.
 */
const announcementValidator = vine.create(
  vine.object({
    title: vine.string().trim().minLength(3).maxLength(80),
    body: vine.string().trim().minLength(3).maxLength(300),
    url: vine
      .string()
      .trim()
      .maxLength(255)
      .regex(/^\/(?![/\\])\S*$/)
      .optional(),
  })
)

export { announcementValidator }
