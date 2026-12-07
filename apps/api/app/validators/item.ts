import vine from '@vinejs/vine'

const name = vine.string().trim()
const description = vine.string().optional()
const price = vine.number().positive()
// Ids only: the service checks they are the store's (another store's is a 404/422, never a hint).
const categoryId = vine.number().withoutDecimals().positive()
const addonIds = vine.array(vine.string().uuid()).distinct().optional()

/** A category id in the route (`:categoryId`). */
const categoryIdValidator = vine.create(categoryId)

/** Choice groups of the item, in display order. */
const optionGroupIds = vine.array(vine.string().uuid()).maxLength(10).distinct().optional()

const storeValidator = vine.create(
  vine.object({
    name,
    description,
    price,
    addonIds,
    optionGroupIds,
  })
)

const updateValidator = vine.create(
  vine.object({
    name: name.optional(),
    description,
    price: price.optional(),
    // Optional: partial updates (e.g. "Marcar esgotado") send only what changes.
    categoryId: categoryId.optional(),
    addonIds,
    optionGroupIds,
    isAvailable: vine.boolean().optional(),
  })
)

const reorderValidator = vine.create(
  vine.object({
    ids: vine.array(vine.string().uuid()).minLength(1),
  })
)

const bulkDeleteValidator = vine.create(
  vine.object({
    ids: vine.array(vine.string().uuid()).minLength(1),
  })
)

export {
  bulkDeleteValidator,
  categoryIdValidator,
  storeValidator,
  updateValidator,
  reorderValidator,
}
