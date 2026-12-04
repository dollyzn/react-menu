import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { forgetLastSeen } from '#helpers/user_activity'

/**
 * A store the person can work in: a store_user row their managers haven't
 * switched off (`disabled_at`). Every membership check goes through this
 * rule (or `User.activeStores`, which applies it to the relation).
 */
export async function hasActiveStore(userId: string, client?: TransactionClientContract) {
  const row = await (client ?? db)
    .from('store_user')
    .where('user_id', userId)
    .whereNull('disabled_at')
    .first()
  return Boolean(row)
}

/** Signs the person out everywhere (their tokens and trusted browsers); how many sessions ended. */
export async function endSessions(trx: TransactionClientContract, userId: string) {
  const ended = await trx.from('auth_access_tokens').where('tokenable_id', userId).delete()
  // Like signing out elsewhere: a trusted browser asks for the code again.
  await trx.from('trusted_devices').where('user_id', userId).delete()
  // Nobody is in the panel any more: "online" goes off right away.
  await trx.from('users').where('id', userId).update({ last_seen_at: null })
  forgetLastSeen(userId)
  return Number(ended) || 0
}

/**
 * After a membership was removed or switched off: without any store left
 * (and not a super user), there's nothing to do signed in, so the sessions end.
 */
export async function endSessionsIfNoStore(trx: TransactionClientContract, userId: string) {
  const user = await trx.from('users').where('id', userId).select('super_user').first()
  if (user?.super_user || (await hasActiveStore(userId, trx))) return
  await endSessions(trx, userId)
}
