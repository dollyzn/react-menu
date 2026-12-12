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
  | { action: 'edit'; original: string; text: string }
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
    return { action: 'edit', original, text: echoText(message) }
  }
  // Reactions and system notices aren't messages in the thread.
  if (isSilent(echo.type)) return { action: 'ignore' }
  return { action: 'new', text: echoText(echo) }
}
