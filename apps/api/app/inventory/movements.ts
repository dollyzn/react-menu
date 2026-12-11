import StockMovementType from '#enums/stock_movement_type'
import AppException from '#exceptions/app_exception'

/**
 * Manual stock entries (pure): what a purchase, a waste or a count does to
 * an ingredient's stock. `InventoryService` loads the ingredients, applies
 * them and records the movements; the assistant's card previews the same.
 */

/** Quantities keep three decimals (grams of a kilo, millilitres of a litre). */
export const roundQuantity = (value: number) => Math.round(value * 1000) / 1000

/** How much an entry moves the stock: a purchase adds, a waste takes, a count sets it. */
export function movementDelta(type: StockMovementType, quantity: number, current: number) {
  if (type === StockMovementType.PURCHASE) return quantity
  if (type === StockMovementType.WASTE) return -quantity
  return quantity - current
}

/**
 * Refuses an entry that makes no sense: a purchase or a waste of nothing, or
 * a waste of more than there is (the stock would go below zero; a count is
 * how to fix a stock that is wrong).
 */
export function assertMovement(
  entry: { type: StockMovementType; quantity: number },
  ingredient: { name: string; unit: string; stockQuantity: number }
) {
  // Rounded like the stock: 0.0004 would be recorded as nothing.
  if (entry.type !== StockMovementType.ADJUSTMENT && roundQuantity(entry.quantity) <= 0) {
    throw new AppException('Informe uma quantidade maior que zero.', 422, 'E_INVALID_QUANTITY')
  }
  if (
    entry.type === StockMovementType.WASTE &&
    roundQuantity(entry.quantity) > roundQuantity(ingredient.stockQuantity)
  ) {
    const left = roundQuantity(Math.max(0, ingredient.stockQuantity))
    throw new AppException(
      `Só há ${String(left).replace('.', ',')} ${ingredient.unit} de ${ingredient.name.toLowerCase()} em estoque. Se o estoque está errado, faça uma contagem.`,
      422,
      'E_NOT_ENOUGH_STOCK',
      { stockQuantity: left }
    )
  }
}

/**
 * The unit gives the stock, its history and every recipe their meaning (200
 * is grams of a kilo; the forecast reads past consumption): an ingredient
 * with any of them keeps it. Another unit is another ingredient.
 */
export function assertUnitChangeable(
  ingredient: { unit: string; stockQuantity: number },
  uses: { recipes: number; hasHistory: boolean }
) {
  const stock = roundQuantity(ingredient.stockQuantity) !== 0
  const { recipes } = uses
  if (!stock && !uses.hasHistory && recipes === 0) return
  const where = [
    stock ? 'o estoque' : uses.hasHistory ? 'o histórico' : null,
    recipes > 0 ? (recipes === 1 ? 'uma receita' : `${recipes} receitas`) : null,
  ]
    .filter(Boolean)
    .join(' e ')
  throw new AppException(
    `Não dá para trocar a unidade: ${where} já estão em ${ingredient.unit}. Cadastre um ingrediente novo com a outra unidade.`,
    409,
    'E_UNIT_IN_USE'
  )
}

/** The stock once the entry is in. */
export function stockAfter(type: StockMovementType, quantity: number, current: number) {
  return roundQuantity(current + movementDelta(type, quantity, current))
}

/**
 * Entries recorded together, and a recipe's lines, name each ingredient once
 * (the card shows one line per ingredient; a recipe would keep only one).
 */
export function assertOneEntryPerIngredient(entries: { ingredientId: number }[]) {
  const ids = entries.map((entry) => entry.ingredientId)
  if (new Set(ids).size !== ids.length) {
    throw new AppException(
      'Um insumo apareceu duas vezes: junte numa movimentação só.',
      422,
      'E_DUPLICATE_INGREDIENT'
    )
  }
}

/**
 * Why an order can't be made with the stock, in the counter's words: how
 * many units are left when one item needs the ingredient, else which items
 * to make fewer of.
 */
export function shortageMessage(
  ingredient: { name: string; stockQuantity: number },
  need: number,
  lines: { name: string; quantity: number }[]
) {
  const ingredientName = ingredient.name.toLowerCase()
  const names = [...new Set(lines.map((line) => line.name))]
  if (lines.length !== 1) {
    return `Não temos ${ingredientName} suficiente para este pedido. Diminua a quantidade de ${names.join(', ')}.`
  }
  const perUnit = need / lines[0].quantity
  const max = Math.max(0, Math.floor((ingredient.stockQuantity + 1e-9) / perUnit))
  return max === 0
    ? `${names[0]} acabou agora.`
    : `Só dá para fazer ${max} ${names[0]} agora (acabando ${ingredientName}).`
}
