/**
 * What the panel says about a customer's audio or photo (ADR 0030): kept
 * (playable), still on its way, or a final reason it isn't there; and for an
 * audio, whether its transcript is there, coming or never will. Pure: every
 * state ends, so the panel never spins forever.
 */

/** Customers' audios and photos, and the files the store sent, are kept this long. */
export const MEDIA_RETENTION_DAYS = 30

/** A file or transcript not there after this long isn't coming any more. */
export const MEDIA_GIVE_UP_MINUTES = 15

export type MediaProblem = 'too_large' | 'failed' | 'expired'
export type TranscriptState = 'done' | 'pending' | 'none'

export function mediaState(input: {
  kind: 'audio' | 'image'
  kept: boolean
  /** Recorded on the row (`too_large`, `failed`). */
  problem: 'too_large' | 'failed' | null
  /** The transcript or caption: null never tried, '' tried and nothing understood. */
  text: string | null
  ageMinutes: number
  retentionDays: number
  /** The store has a key to transcribe audios with. */
  canHear: boolean
}): { problem: MediaProblem | null; transcript: TranscriptState | null } {
  const problem: MediaProblem | null = input.kept
    ? null
    : (input.problem ??
      (input.ageMinutes >= input.retentionDays * 24 * 60
        ? 'expired'
        : input.ageMinutes >= MEDIA_GIVE_UP_MINUTES
          ? 'failed'
          : null))
  if (input.kind !== 'audio') return { problem, transcript: null }
  if (input.text) return { problem, transcript: 'done' }
  const over =
    input.text === '' ||
    !input.canHear ||
    input.problem !== null ||
    problem !== null ||
    input.ageMinutes >= MEDIA_GIVE_UP_MINUTES
  return { problem, transcript: over ? 'none' : 'pending' }
}
