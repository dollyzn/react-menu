import type { LucidRow } from '@adonisjs/lucid/types/model'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'

/** The fields a bulk edit can set. */
type Fields = {
  price?: number
  isAvailable?: boolean
  /** Texts (Pipo's cards); a null description clears it. */
  name?: string
  description?: string | null
}

const FIELDS = ['price', 'isAvailable', 'name', 'description'] as const

/** A field's value to compare: no description is null, as an empty one. */
const valueOf = (value: Fields[keyof Fields]) => (value === '' ? null : (value ?? null))

/**
 * One row of a bulk edit. The client sends the final values (already
 * computed from "+10%", "R$ 12,90"…) and what it saw of the row, so a
 * retry can't apply a change twice and a concurrent edit isn't overwritten:
 * - `updatedAt` (the panel): any change to the row since counts;
 * - `seen` (Pipo's cards): only a change to a field this row sets counts,
 *   as read. Another card of the same answer may have changed the row's
 *   other fields meanwhile (the price, then the description).
 */
export type BulkChange = Fields & { id: string } & (
    { updatedAt: string; seen?: undefined } | { seen: Fields; updatedAt?: undefined }
  )

type Editable = LucidRow & {
  id: string
  updatedAt: DateTime
  price: number
  isAvailable: boolean
  name: string
  description: string | null
}

const alreadyApplied = (row: Editable, change: BulkChange) =>
  (change.price === undefined || row.price === change.price) &&
  (change.isAvailable === undefined || row.isAvailable === change.isAvailable) &&
  (change.name === undefined || row.name === change.name) &&
  (change.description === undefined || (row.description ?? null) === change.description)

/**
 * Applies the changes to rows the caller loaded and locked (FOR UPDATE)
 * in `trx`; saves go through the same transaction (another connection
 * would wait on those locks forever). All or nothing: if any row is gone or changed
 * since the client loaded it (see `BulkChange`), nothing is saved and the 409 lists them. A
 * row that already has the requested values counts as done (a repeated
 * request succeeds).
 */
export async function applyBulkChanges(
  rows: Editable[],
  changes: BulkChange[],
  trx: TransactionClientContract
) {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const stale = changes
    .filter((change) => {
      const row = byId.get(change.id)
      if (!row) return true
      if (alreadyApplied(row, change)) return false
      const seen = change.seen
      if (seen) {
        return FIELDS.some(
          (field) => change[field] !== undefined && valueOf(row[field]) !== valueOf(seen[field])
        )
      }
      return row.updatedAt.toMillis() !== DateTime.fromISO(change.updatedAt).toMillis()
    })
    .map((change) => change.id)

  if (stale.length) {
    throw new AppException(
      'Alguns itens mudaram desde que você abriu a edição. Revise e salve de novo.',
      409,
      'E_STALE_ROWS',
      { ids: stale }
    )
  }

  let updated = 0
  for (const change of changes) {
    const row = byId.get(change.id)!
    if (alreadyApplied(row, change)) continue
    if (change.price !== undefined) row.price = change.price
    if (change.isAvailable !== undefined) row.isAvailable = change.isAvailable
    if (change.name !== undefined) row.name = change.name
    if (change.description !== undefined) row.description = change.description
    await row.useTransaction(trx).save()
    updated++
  }
  return updated
}
