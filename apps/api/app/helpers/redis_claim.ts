import { randomUUID } from 'node:crypto'
import logger from '@adonisjs/core/services/logger'
import redis from '@adonisjs/redis/services/main'

/** Deletes the key only while it still holds this claim: one past its time may be someone else's now. */
const DELETE_IF_OURS = `
if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end
return 0
`

/**
 * Holds `key` so one process at a time does something, `ttlSeconds` at most
 * (it frees itself if the process dies). Null when someone else holds it;
 * otherwise, how to let it go (best effort: a failure is logged).
 */
export async function claimKey(key: string, ttlSeconds: number) {
  const owner = randomUUID()
  if (!(await redis.set(key, owner, 'EX', ttlSeconds, 'NX'))) return null
  return async () => {
    await redis
      .eval(DELETE_IF_OURS, 1, key, owner)
      .catch((error) => logger.warn({ err: error, key }, 'could not release a claim'))
  }
}
