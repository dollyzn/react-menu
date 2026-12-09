import { randomInt } from 'node:crypto'
import { DateTime } from 'luxon'

/**
 * The history sign-in's codes and timing (ADR 0025), without I/O.
 * Unit-tested in `tests/unit/customer_login_rules.spec.ts`.
 */

/** Codes the customer sends: no 0/O, 1/I/L, 5/S, 8/B, 2/Z to misread. */
export const MESSAGE_CODE_ALPHABET = 'ACDEFGHJKMNPQRTUVWXY34679'
export const MESSAGE_CODE_LENGTH = 6
/** How long a "Entrar pelo WhatsApp" challenge waits for the message. */
export const CHALLENGE_MINUTES = 10
/** Typed guesses per challenge. */
export const MAX_ATTEMPTS = 5
/** Codes sent to one phone per SENDS_WINDOW_MINUTES (each costs the store a message). */
export const SENDS_PER_PHONE = 3
export const SENDS_WINDOW_MINUTES = 15
/** A verified challenge may still be claimed this long after (the page was in the background). */
export const VERIFIED_CLAIM_MINUTES = 30

/** The code the customer sends us from WhatsApp. */
export function messageCode() {
  return Array.from(
    { length: MESSAGE_CODE_LENGTH },
    () => MESSAGE_CODE_ALPHABET[randomInt(MESSAGE_CODE_ALPHABET.length)]
  ).join('')
}

/** The 6 digits we send by the authentication template. */
export function typedCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, '0')
}

/** Runs of the code's letters longer than this are text, not a code with a typo around it. */
const MAX_GLUED_RUN = MESSAGE_CODE_LENGTH + 4
/** Candidates looked up per message (the webhook sees every text the store gets). */
const MAX_CANDIDATES = 20

/**
 * The message codes a WhatsApp text may carry ("Código: ab3d7f" counts too).
 * A code glued to a few other letters ("VAC3D7F") is still found: every
 * 6-character window of a short run. Longer runs and long texts give no more
 * than MAX_CANDIDATES, so a long chat message can't match by chance.
 */
export function codesIn(text: string) {
  const runs = text.toUpperCase().match(new RegExp(`[${MESSAGE_CODE_ALPHABET}]+`, 'g')) ?? []
  const candidates = new Set<string>()
  for (const run of runs) {
    if (run.length < MESSAGE_CODE_LENGTH || run.length > MAX_GLUED_RUN) continue
    for (let at = 0; at + MESSAGE_CODE_LENGTH <= run.length; at++) {
      candidates.add(run.slice(at, at + MESSAGE_CODE_LENGTH))
      if (candidates.size >= MAX_CANDIDATES) return [...candidates]
    }
  }
  return [...candidates]
}

/**
 * Whether a challenge can no longer be claimed: a verified one 30 minutes
 * after the proof (the message arrived just in time), any other once expired.
 */
export function claimIsOver(
  challenge: { verifiedAt: DateTime | null; expiresAt: DateTime },
  now: DateTime = DateTime.now()
) {
  return challenge.verifiedAt
    ? challenge.verifiedAt < now.minus({ minutes: VERIFIED_CLAIM_MINUTES })
    : challenge.expiresAt <= now
}
