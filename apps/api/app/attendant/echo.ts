import type { DateTime } from 'luxon'
import type { MessageContent } from '#models/whatsapp_message'
import type { EchoContent, EchoMessage } from '#whatsapp/webhook'
import { isSilent } from '#attendant/inbound'

/**
 * Messages the store sends from the WhatsApp Business app on its phone
 * (coexistence's `smb_message_echoes`), as Conversas shows them: text, a
 * file by its caption or kind (the file itself isn't kept). Pure.
 */

/** Longest text kept for one (WhatsApp allows 4096). */
const MAX_TEXT = 4096

/** What an echo says, in the thread. */
export function echoText(content: EchoContent): string {
  const caption = (value?: string) => value?.trim() || null
  switch (content.type) {
    case 'text':
      return (content.text?.body ?? '').slice(0, MAX_TEXT)
    case 'image': {
      const text = caption(content.image?.caption)
      return (text ? `📷 ${text}` : '📷 Foto').slice(0, MAX_TEXT)
    }
    case 'video': {
      const text = caption(content.video?.caption)
      return (text ? `🎥 ${text}` : '🎥 Vídeo').slice(0, MAX_TEXT)
    }
    case 'audio':
      return '🎤 Áudio'
    case 'document': {
      const name = caption(content.document?.filename) ?? 'Documento'
      const text = caption(content.document?.caption)
      return (text ? `📄 ${name}\n${text}` : `📄 ${name}`).slice(0, MAX_TEXT)
    }
    case 'sticker':
      return 'Figurinha'
    case 'location': {
      const place = caption(content.location?.name) ?? caption(content.location?.address)
      return place ? `📍 ${place}` : '📍 Localização'
    }
    case 'contacts': {
      const name = caption(content.contacts?.[0]?.name?.formatted_name)
      return name ? `👤 ${name}` : '👤 Contato'
    }
    default:
      return 'Mensagem enviada pelo celular'
  }
}

/** What to do with an echo: a new message, a change to one sent before, or nothing. */
export type EchoAction =
  | { action: 'new'; text: string }
  | { action: 'edit'; original: string; message: EchoContent }
  | { action: 'revoke'; original: string }
  | { action: 'ignore' }

export const DELETED_TEXT = '🚫 Mensagem apagada'

export function echoAction(echo: EchoMessage): EchoAction {
  if (echo.type === 'revoke') {
    const original = echo.revoke?.original_message_id
    return original ? { action: 'revoke', original } : { action: 'ignore' }
  }
  if (echo.type === 'edit') {
    const original = echo.edit?.original_message_id
    const message = echo.edit?.message
    if (!original || !message) return { action: 'ignore' }
    return { action: 'edit', original, message }
  }
  // Reactions and system notices aren't messages in the thread.
  if (isSilent(echo.type)) return { action: 'ignore' }
  return { action: 'new', text: echoText(echo) }
}

/** A file's caption in an edit (what WhatsApp lets one change in a photo or document). */
function captionOf(content: EchoContent) {
  const caption =
    content.image?.caption ?? content.video?.caption ?? content.document?.caption ?? null
  return caption?.trim() || null
}

/**
 * A message of the conversation once the phone edited or deleted it (the
 * app shows ours too, so any of them): deleted, it reads "Mensagem
 * apagada"; edited, a text takes the new words and a file the new caption;
 * null when there's nothing it could change (a carousel, buttons).
 */
export function changedContent(
  content: MessageContent,
  change: { action: 'edit'; message: EchoContent } | { action: 'revoke' }
): MessageContent | null {
  if (change.action === 'revoke') return { type: 'text', body: DELETED_TEXT }
  if (content.type === 'text') return { ...content, body: echoText(change.message) }
  if (content.type === 'media') return { ...content, caption: captionOf(change.message) }
  return null
}

/**
 * The WhatsApp Business app's own greeting and away messages go out at once
 * and echo like a person's: one this close after the customer's message is
 * taken for the app's, shown but not a person taking over.
 */
export const AUTOMATIC_WITHIN_SECONDS = 3

export function looksAutomatic(sentAt: DateTime, customerAt: DateTime) {
  const seconds = sentAt.diff(customerAt, 'seconds').seconds
  return seconds >= 0 && seconds <= AUTOMATIC_WITHIN_SECONDS
}
