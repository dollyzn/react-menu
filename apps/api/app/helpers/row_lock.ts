import type { LucidModel, ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'

/**
 * Locks the rows read until the transaction ends: whoever edits or locks
 * them this way next waits. `FOR NO KEY UPDATE`, not `forUpdate()`: the
 * foreign-key check of an order's line takes a `KEY SHARE` lock on its item
 * and add-ons, and lines go in bag order, so a full lock over several of
 * them could deadlock with a checkout.
 */
export function lockForEdit<Model extends LucidModel, Result>(
  query: ModelQueryBuilderContract<Model, Result>
) {
  query.knexQuery.forNoKeyUpdate()
  return query
}
