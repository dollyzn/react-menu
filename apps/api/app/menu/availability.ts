import type { IngredientUnit } from '@react-menu/contracts'

/**
 * Whether an item can be ordered, and why not (pure): the menu marks it
 * "Esgotado" by these rules (`#menu/present`), and Pipo explains them
 * (`menu_items`). Stock is what the store's recipes still make
 * (`InventoryService.capacities`; null = no recipe, never runs out).
 */

/** An add-on as an option: its switch and the units its recipe still makes. */
export type OptionStock = { name: string; isAvailable: boolean; stockLeft: number | null }

export type GroupStock = {
  id: string
  name: string
  minChoices: number
  allowRepeat: boolean
  options: OptionStock[]
}

export type ItemStock = {
  isAvailable: boolean
  stockLeft: number | null
  groups: GroupStock[]
}

/** Why an option can't be picked now: switched off, or its recipe out of stock. */
export type OptionBlock = 'paused' | 'stock'

export type SoldOutReason =
  /** The item's own switch is off. */
  | { kind: 'paused' }
  /** Its own recipe is out of stock. */
  | { kind: 'stock' }
  /** A required group can't be filled: too few of its options on sale. */
  | {
      kind: 'group'
      groupId: string
      group: string
      minChoices: number
      /** Options still on sale. */
      onSale: number
      /** The options that can't be picked, and why. */
      blocked: { name: string; why: OptionBlock }[]
    }

export function optionBlock(option: Pick<OptionStock, 'isAvailable' | 'stockLeft'>) {
  if (!option.isAvailable) return 'paused' as const
  if (option.stockLeft === 0) return 'stock' as const
  return null
}

/**
 * Whether the customer can still make the group's minimum of picks. With
 * repeats one option fills several picks as far as its stock goes ("Queijo"
 * twice); without, each pick is another option. Each option's stock is
 * counted apart, so an ingredient they share (the minis' dough) may allow
 * fewer picks than this says: the order's stock check stays the judge.
 */
export function groupFillable(group: Omit<GroupStock, 'id' | 'name'>) {
  const onSale = group.options.filter((option) => optionBlock(option) === null)
  if (!group.allowRepeat) return onSale.length >= group.minChoices
  const picks = onSale.reduce((sum, option) => sum + (option.stockLeft ?? Infinity), 0)
  return picks >= group.minChoices
}

/** Why the item is sold out on the menu; empty = it can be ordered. */
export function soldOutReasons(item: ItemStock): SoldOutReason[] {
  const reasons: SoldOutReason[] = []
  if (!item.isAvailable) reasons.push({ kind: 'paused' })
  if (item.stockLeft === 0) reasons.push({ kind: 'stock' })
  for (const group of item.groups) {
    if (groupFillable(group)) continue
    const blocked = group.options.flatMap((option) => {
      const why = optionBlock(option)
      return why ? [{ name: option.name, why }] : []
    })
    reasons.push({
      kind: 'group',
      groupId: group.id,
      group: group.name,
      minChoices: group.minChoices,
      onSale: group.options.length - blocked.length,
      blocked,
    })
  }
  return reasons
}

/** An ingredient the stock lacks for one unit of something on the menu. */
export type MissingIngredient = {
  name: string
  unit: IngredientUnit
  stock: number
  /** What one unit takes (the most among `usedBy`). */
  perUnit: number
  /** What it blocks: the item or the options, by name. */
  usedBy: string[]
}

/**
 * The ingredients that stop these owners (an item, or options of a group):
 * those whose stock is below what one unit takes. One ingredient shared by
 * several options (the dough of every flavor) comes once, naming them all.
 */
export function missingIngredients(
  owners: { name: string; recipe: { ingredientId: number; quantity: number }[] }[],
  ingredients: Map<number, { name: string; unit: IngredientUnit; stockQuantity: number }>
): MissingIngredient[] {
  const missing = new Map<number, MissingIngredient>()
  for (const owner of owners) {
    for (const row of owner.recipe) {
      const ingredient = ingredients.get(row.ingredientId)
      if (!ingredient || row.quantity <= 0 || ingredient.stockQuantity >= row.quantity) continue
      const entry = missing.get(row.ingredientId) ?? {
        name: ingredient.name,
        unit: ingredient.unit,
        stock: Math.max(0, ingredient.stockQuantity),
        perUnit: 0,
        usedBy: [],
      }
      entry.perUnit = Math.max(entry.perUnit, row.quantity)
      if (!entry.usedBy.includes(owner.name)) entry.usedBy.push(owner.name)
      missing.set(row.ingredientId, entry)
    }
  }
  // The one blocking the most first.
  return [...missing.values()].sort((a, b) => b.usedBy.length - a.usedBy.length)
}
