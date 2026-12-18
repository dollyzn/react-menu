import Bowser from 'bowser'
import type { AccountSession } from '@react-menu/contracts'

/** An `auth_access_tokens` row as "Sessões ativas" reads it. */
export type SessionRow = {
  id: number | string
  user_agent: string | null
  ip_address: string | null
  signed_in_at: Date | null
  created_at: Date
  last_used_at: Date | null
  expires_at: Date | null
  trusted_device_id: string | null
}

/** "Chrome 141", "Windows 10", "iOS 18.1", desktop/mobile/tablet from a user agent. */
export function describeDevice(userAgent: string | null | undefined) {
  if (!userAgent) return { browser: null, os: null, device: 'desktop' as const }
  const { browser, os, platform } = Bowser.parse(userAgent)
  const major = browser.version?.split('.')[0]
  return {
    browser: browser.name ? [browser.name, major].filter(Boolean).join(' ') : null,
    os: os.name ? [os.name, osVersion(os)].filter(Boolean).join(' ') : null,
    device:
      platform.type === 'mobile'
        ? ('mobile' as const)
        : platform.type === 'tablet'
          ? ('tablet' as const)
          : ('desktop' as const),
  }
}

/**
 * Windows reads best by its marketing name ("10", not "NT 10.0"); browsers
 * freeze macOS at 10.15.7 in the user agent, so its version says nothing.
 */
function osVersion(os: Bowser.Parser.OSDetails) {
  if (os.name === 'Windows') return os.versionName ?? null
  if (os.name === 'macOS') return null
  return os.version ?? null
}

/** "Chrome 141 em Windows 10" for the sign-in code e-mail: where the sign-in came from. */
export function deviceName(userAgent: string | null | undefined) {
  const { browser, os } = describeDevice(userAgent)
  return [browser, os].filter(Boolean).join(' em ') || null
}

/**
 * "Sessões ativas": the current session first, then by last activity. A
 * session is trusted while the device it signed in with still is (30 days;
 * a session renewed past that is no longer trusted).
 */
export function presentSessions(
  rows: SessionRow[],
  trustedDeviceIds: Set<string>,
  currentId: string | number | undefined
): AccountSession[] {
  return rows
    .map((row) => ({
      id: Number(row.id),
      current: String(row.id) === String(currentId),
      ...describeDevice(row.user_agent),
      ipAddress: row.ip_address,
      signedInAt: new Date(row.signed_in_at ?? row.created_at).toISOString(),
      lastActiveAt: new Date(row.last_used_at ?? row.created_at).toISOString(),
      expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
      trusted: Boolean(row.trusted_device_id && trustedDeviceIds.has(row.trusted_device_id)),
    }))
    .sort((a, b) =>
      a.current !== b.current ? (a.current ? -1 : 1) : b.lastActiveAt.localeCompare(a.lastActiveAt)
    )
}
