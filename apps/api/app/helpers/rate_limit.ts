import { sha256 } from '#helpers/secret_hash'

/**
 * A limiter key as logs may show it. Keys carry who is limited (an IP, an
 * e-mail, a user id: `login_<ip>_<email>`, `global_user_<id>`), so only the
 * limit's name is kept (the leading lowercase words) with a short hash of the
 * whole key, enough to tell whether it is the same client again.
 */
export function describeLimitKey(key: string | number) {
  const text = String(key)
  const words: string[] = []
  for (const part of text.split('_')) {
    if (!/^[a-z]+$/.test(part)) break
    words.push(part)
  }
  return { limit: words.join('_') || 'unknown', client: sha256(text).slice(0, 12) }
}
