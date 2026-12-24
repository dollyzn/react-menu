import { createHmac } from 'node:crypto'
import env from '#start/env'

/**
 * A limiter key as logs may show it. Keys carry who is limited (an IP, an
 * e-mail, a user id: `login_<ip>_<email>`, `global_user_<id>`), so only the
 * limit's name is kept (the leading lowercase words) with a short HMAC of the
 * whole key, enough to tell whether it is the same client again. Keyed by
 * APP_KEY: a plain hash of `global_ip_<ip>` is reversed by trying every IPv4.
 */
export function describeLimitKey(key: string | number) {
  const text = String(key)
  const words: string[] = []
  for (const part of text.split('_')) {
    if (!/^[a-z]+$/.test(part)) break
    words.push(part)
  }
  const client = createHmac('sha256', env.get('APP_KEY'))
    .update(`limit:${text}`)
    .digest('hex')
    .slice(0, 12)
  return { limit: words.join('_') || 'unknown', client }
}
