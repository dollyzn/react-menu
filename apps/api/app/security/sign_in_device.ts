import Bowser from 'bowser'

/** How far back a device still counts as known: older sign-ins are pruned. */
export const KNOWN_DEVICE_DAYS = 90

/**
 * The device of a sign-in, as the new-sign-in alert compares it: browser and
 * system names without versions ("Chrome em Windows"), so an update doesn't
 * look like a new device. Null when the user agent says nothing useful.
 */
export function deviceKey(userAgent: string | null | undefined) {
  if (!userAgent) return null
  const { browser, os } = Bowser.parse(userAgent)
  const parts = [browser.name, os.name].filter(Boolean)
  return parts.length ? parts.join(' em ') : null
}

/**
 * Whether a sign-in deserves the "Novo acesso" e-mail: the account signed in
 * before (its first sign-in, an invite, sends none) and this device isn't
 * among the ones it used in the last KNOWN_DEVICE_DAYS. A sign-in whose
 * device can't be told (no user agent) is new unless one like it was seen.
 */
export function isUnfamiliarSignIn(input: {
  device: string | null
  knownDevices: (string | null)[]
  signedInBefore: boolean
}) {
  return input.signedInBefore && !input.knownDevices.includes(input.device)
}

/** How long the "Não foi você?" link of a new-sign-in e-mail works. */
export const SECURE_LINK_DAYS = 7

/**
 * What a "Não foi você?" link does: `secure` the account, answer `done`
 * (it was used already: clicking again answers the same, even after it
 * expired), or `invalid` (unknown, or expired before it was used).
 */
export function secureLinkState(
  signIn: { createdAt: Date; securedAt: Date | null } | null,
  now: Date = new Date()
): 'secure' | 'done' | 'invalid' {
  if (!signIn) return 'invalid'
  if (signIn.securedAt) return 'done'
  const expiresAt = signIn.createdAt.getTime() + SECURE_LINK_DAYS * 24 * 60 * 60 * 1000
  return now.getTime() > expiresAt ? 'invalid' : 'secure'
}

const countryNames = new Intl.DisplayNames(['pt-BR'], { type: 'region', fallback: 'none' })

/** "Brasil" for "BR"; null for no code, "ZZ" (unknown region) or one Intl doesn't know. */
export function countryName(code: string | null | undefined) {
  if (!code || !/^[A-Z]{2}$/.test(code) || code === 'ZZ') return null
  try {
    const name = countryNames.of(code)
    return name && name !== code ? name : null
  } catch {
    return null
  }
}
