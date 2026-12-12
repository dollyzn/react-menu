import redis from '@adonisjs/redis/services/main'
import type { EchoAction } from '#attendant/echo'

/**
 * Edits and deletions the store makes on its phone (coexistence's echoes)
 * of a message we don't have yet: the phone's own (late, or waiting for the
 * customer's message) or one of ours whose wamid isn't saved yet. They wait
 * in Redis for it.
 */

/** How long the phone's echoes, their statuses and changes wait for what they need. */
export const PHONE_WAIT_SECONDS = 24 * 60 * 60

export type PendingChange = {
  change: Exclude<EchoAction, { action: 'new' } | { action: 'ignore' }>
  /** Meta's time of the change, in Unix seconds. */
  at: number
}

const changeKey = (storeId: string, wamid: string) => `whatsapp:phone-change:${storeId}:${wamid}`

/**
 * The latest change of a message not here yet waits for it (a deletion
 * wins); run under the wamid's lock (`lockWamidInStore`).
 */
export async function keepPendingChange(
  storeId: string,
  change: PendingChange['change'],
  at: number
) {
  const key = changeKey(storeId, change.original)
  const raw = await redis.get(key)
  const kept = raw ? (JSON.parse(raw) as PendingChange) : null
  if (kept && (kept.change.action === 'revoke' || kept.at > at)) return
  await redis.set(key, JSON.stringify({ change, at }), 'EX', PHONE_WAIT_SECONDS)
}

export async function pendingChange(storeId: string, wamid: string) {
  const raw = await redis.get(changeKey(storeId, wamid))
  return raw ? (JSON.parse(raw) as PendingChange) : null
}

/** Once the message is saved with it (a failure keeps it for Meta's new delivery). */
export async function dropPendingChange(storeId: string, wamid: string) {
  await redis.del(changeKey(storeId, wamid))
}
