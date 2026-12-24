import type { LucidModel, ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import { containing } from '#helpers/like'

/** A filter from the query string: one value or several (`?field=a&field=b`). */
export type MultiString = string | string[]

function expandStrings(value: MultiString | undefined): string[] {
  if (value === undefined) return []
  const arr = Array.isArray(value) ? value : [value]
  return arr.map((s) => s.trim()).filter((s) => s.length > 0)
}

/** One term: `ILIKE %term%` (any case; `%` and `_` in it are text). Several: OR on the same column. */
export function whereLikeAnyColumn<Model extends LucidModel>(
  query: ModelQueryBuilderContract<Model>,
  column: string,
  value: MultiString | undefined
) {
  const terms = expandStrings(value)
  if (terms.length === 0) return
  if (terms.length === 1) {
    query.whereILike(column, containing(terms[0]))
    return
  }
  query.where((b) => {
    b.whereILike(column, containing(terms[0]))
    for (let i = 1; i < terms.length; i++) {
      b.orWhereILike(column, containing(terms[i]))
    }
  })
}

/** One value: `where col = v`. Several: `whereIn(col, values)`. */
export function whereEqOrInColumn<Model extends LucidModel>(
  query: ModelQueryBuilderContract<Model>,
  column: string,
  value: MultiString | undefined
) {
  const vals = expandStrings(value)
  if (vals.length === 0) return
  if (vals.length === 1) {
    query.where(column, vals[0])
    return
  }
  query.whereIn(column, vals)
}
