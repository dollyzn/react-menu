import type { OrderLineInput } from '@react-menu/contracts'

/**
 * The cart of a WhatsApp conversation (ADR 0030), pure: what the customer
 * asked for, as order lines (ids only; the API prices them, rule 6).
 * Unit-tested in `tests/unit/whatsapp_attendant_rules.spec.ts`.
 */

export type CartLine = {
  itemId: string
  quantity: number
  addonIds?: string[]
  choices?: { groupId: string; addonId: string }[]
  notes?: string
}

/** Lines past this are refused (an order takes 50). */
export const MAX_CART_LINES = 30
export const MAX_QUANTITY = 50

/** Two lines are the same when the item, the add-ons, the picks and the notes are. */
function sameLine(a: CartLine, b: CartLine) {
  const sorted = (values: string[] = []) => [...values].sort().join(',')
  const picks = (line: CartLine) =>
    sorted((line.choices ?? []).map((choice) => `${choice.groupId}:${choice.addonId}`))
  return (
    a.itemId === b.itemId &&
    sorted(a.addonIds) === sorted(b.addonIds) &&
    picks(a) === picks(b) &&
    (a.notes ?? '') === (b.notes ?? '')
  )
}

/** A line without empty parts (what the cart keeps). */
function clean(line: CartLine): CartLine {
  return {
    itemId: line.itemId,
    quantity: line.quantity,
    ...(line.addonIds?.length && { addonIds: [...line.addonIds] }),
    ...(line.choices?.length && { choices: line.choices.map((choice) => ({ ...choice })) }),
    ...(line.notes?.trim() && { notes: line.notes.trim().slice(0, 200) }),
  }
}

/** Adds a line, or more of the same one. Returns a new cart. */
export function addLine(cart: CartLine[], line: CartLine): CartLine[] {
  const index = cart.findIndex((existing) => sameLine(existing, line))
  if (index >= 0) {
    const next = cart.map((existing) => ({ ...existing }))
    next[index].quantity = Math.min(MAX_QUANTITY, next[index].quantity + line.quantity)
    return next
  }
  if (cart.length >= MAX_CART_LINES) throw new CartError('O pedido já tem itens demais.')
  return [...cart, clean(line)]
}

/**
 * Takes `quantity` units off the line at `index` (1-based, as the summary
 * numbers them), or the whole line without a quantity.
 */
export function removeLine(cart: CartLine[], index: number, quantity?: number): CartLine[] {
  const line = cart[index - 1]
  if (!line) throw new CartError(`Não há o item ${index} no pedido.`)
  if (quantity === undefined || quantity >= line.quantity) {
    return cart.filter((_, position) => position !== index - 1)
  }
  return cart.map((existing, position) =>
    position === index - 1 ? { ...existing, quantity: existing.quantity - quantity } : existing
  )
}

/** The lines as `OrderService` takes them. */
export function orderLines(cart: CartLine[]): OrderLineInput[] {
  return cart.map(clean)
}

export function unitsIn(cart: CartLine[]) {
  return cart.reduce((sum, line) => sum + line.quantity, 0)
}

/** A cart change the customer (or the model) should read and fix. */
export class CartError extends Error {}
