import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import env from '#start/env'

/** How tokens and secrets are kept: only their SHA-256 (hex). */
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

/**
 * Short codes we send (10⁶ values) are kept as an HMAC keyed by APP_KEY and
 * bound to their challenge: a leaked row can't be brute-forced offline.
 */
export const codeHmac = (challengeId: string, code: string) =>
  createHmac('sha256', env.get('APP_KEY')).update(`${challengeId}:${code}`).digest('hex')

/** Compares two hashes in constant time. */
export const sameHash = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
