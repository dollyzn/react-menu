import type { AssistantModelChoice, AssistantTokens } from '@react-menu/contracts'
import { usageCost } from '#assistant/pricing'

/**
 * Who uses Pipo the most: usage rows (per person, store and model) summed
 * per person or per store, with the estimated cost at each store's prices.
 * Pure: the repositories read the rows.
 */

export type UsageRow = {
  userId?: string | null
  storeId: string
  model: string
  questions: number
  requests: number
  tokens: AssistantTokens
  cacheWrite: number
  lastUsedAt?: Date | null
}

/** A store's offered models (their own prices), by store id. */
export type OfferedModels = Map<
  string,
  Pick<AssistantModelChoice, 'id' | 'provider' | 'model' | 'pricing'>[]
>

export type UsageTotal = {
  questions: number
  requests: number
  tokens: AssistantTokens
  /** US$ of the rows with a price; null when none had one. */
  cost: number | null
  /** Some tokens had no price: the cost is short. */
  partial: boolean
  lastUsedAt: Date | null
  storeIds: string[]
}

const emptyTotal = (): UsageTotal => ({
  questions: 0,
  requests: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cachedInput: 0 },
  cost: null,
  partial: false,
  lastUsedAt: null,
  storeIds: [],
})

/** Adds a row to a total (cost at the row's store prices). */
function add(total: UsageTotal, row: UsageRow, offered: OfferedModels) {
  total.questions += row.questions
  total.requests += row.requests
  total.tokens.input += row.tokens.input
  total.tokens.output += row.tokens.output
  total.tokens.reasoning += row.tokens.reasoning
  total.tokens.cachedInput += row.tokens.cachedInput
  const cost = usageCost(row.model, row.tokens, row.cacheWrite, offered.get(row.storeId))
  if (cost === null) total.partial ||= row.tokens.input + row.tokens.output > 0
  else total.cost = (total.cost ?? 0) + cost
  if (row.lastUsedAt && (!total.lastUsedAt || row.lastUsedAt > total.lastUsedAt)) {
    total.lastUsedAt = row.lastUsedAt
  }
  if (!total.storeIds.includes(row.storeId)) total.storeIds.push(row.storeId)
  return total
}

/** Rows summed by a key, most questions first (then most spent). */
export function totalsBy<R extends UsageRow, K extends string | null>(
  rows: R[],
  keyOf: (row: R) => K,
  offered: OfferedModels
) {
  const totals = new Map<K, UsageTotal>()
  for (const row of rows) {
    const key = keyOf(row)
    totals.set(key, add(totals.get(key) ?? emptyTotal(), row, offered))
  }
  return [...totals.entries()]
    .map(([key, total]) => ({ key, ...total }))
    .sort(
      (a, b) =>
        b.questions - a.questions || (b.cost ?? 0) - (a.cost ?? 0) || b.requests - a.requests
    )
}

/** Every row summed. */
export function grandTotal(rows: UsageRow[], offered: OfferedModels) {
  return rows.reduce((total, row) => add(total, row, offered), emptyTotal())
}
