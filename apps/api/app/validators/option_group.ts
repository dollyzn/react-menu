import vine from '@vinejs/vine'

/**
 * A choice group: its options are the store's add-ons, in display order,
 * each with its price in this group (null = the add-on's own price).
 */
export const optionGroupValidator = vine.create(
  vine.object({
    name: vine.string().trim().minLength(1).maxLength(120),
    minChoices: vine.number().withoutDecimals().min(0).max(20),
    maxChoices: vine.number().withoutDecimals().min(1).max(20),
    /** The same option may be picked more than once. */
    allowRepeat: vine.boolean().optional(),
    /** A word of the item's name the pick replaces on the staff screens ("Queijo"). */
    replacesInName: vine.string().trim().maxLength(40).nullable().optional(),
    /** The pick goes at the end of the item's name on the staff screens. */
    appendsToName: vine.boolean().optional(),
    /** Price by pick order (the last value repeats); null = each option's price. */
    pickPrices: vine
      .array(vine.number().min(0).max(99999.99).decimal([0, 2]))
      .minLength(1)
      .maxLength(20)
      .nullable()
      .optional(),
    options: vine
      .array(
        vine.object({
          addonId: vine.string().uuid(),
          price: vine.number().min(0).max(99999.99).decimal([0, 2]).nullable(),
        })
      )
      .minLength(1)
      .maxLength(30)
      .distinct('addonId'),
  })
)
