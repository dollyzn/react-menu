import vine from '@vinejs/vine'
import { sameText } from '#helpers/like'

const name = vine.string().trim()
const password = vine.string().minLength(6).maxLength(512)
const storeIds = vine.array(
  vine
    .string()
    .uuid()
    .exists(async (db, value) => await db.from('stores').select('id').where('id', value).first())
)

const storeValidator = vine.create(
  vine.object({
    name,
    email: vine
      .string()
      .email()
      .trim()
      .normalizeEmail()
      .unique(async (db, value) => {
        // Any case: "Ana@x" and "ana@x" are one address.
        const match = await db
          .from('users')
          .select('id')
          .whereRaw(...sameText('email', value))
          .first()
        return !match
      }),
    password,
  })
)

const updateValidator = vine.create(
  vine.object({
    name,
    email: vine
      .string()
      .email()
      .trim()
      .normalizeEmail()
      .unique(async (db, value, field) => {
        const userId = field.data.params.id
        const match = await db
          .from('users')
          .select('id')
          .whereRaw(...sameText('email', value))
          .andWhereNot('id', userId)
          .first()

        return !match
      }),
    password: password.optional(),
    storeIds,
  })
)

export { storeValidator, updateValidator }
