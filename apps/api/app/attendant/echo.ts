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
 * app shows ours too, so any of them) at `at` (Meta's Unix seconds):
 * deleted, it reads "Mensagem apagada" for good; edited, a text takes the
 * new words and a file the new caption. Null when there's nothing to change:
 * deleted already, a change older than the last one (a late delivery), or an
 * edit of a message without words of its own (a carousel, buttons).
 */
export function changedContent(
  content: MessageContent,
  change: { action: 'edit'; message: EchoContent } | { action: 'revoke' },
  at: number
): MessageContent | null {
  const done = 'deleted' in content && content.deleted
  const since = 'changedAt' in content ? content.changedAt : undefined
  if (done || (since !== undefined && at < since)) return null
  // Deleted, any message (buttons and carousels too) reads so.
  if (change.action === 'revoke') {
    // The pause it found stays: it may still have to be put back.
    const pauseBefore = 'pauseBefore' in content ? content.pauseBefore : undefined
    return {
      type: 'text',
      body: DELETED_TEXT,
      deleted: true,
      changedAt: at,
      ...(pauseBefore ? { pauseBefore } : {}),
    }
  }
  if (content.type !== 'text' && content.type !== 'media') return null
  const message = editedMessage(change.message)
  if (!message) return null
  if (content.type === 'text') return { ...content, body: echoText(message), changedAt: at }
  return { ...content, caption: captionOf(message), changedAt: at }
}

/** An edit's new message, its type told by what it carries when Meta leaves it out; null without words. */
function editedMessage(message: EchoContent): EchoContent | null {
  const type =
    message.type ||
    (message.text
      ? 'text'
      : message.image
        ? 'image'
        : message.video
          ? 'video'
          : message.document
            ? 'document'
            : null)
  if (!type) return null
  if (type === 'text' && !message.text?.body) return null
  return { ...message, type }
}

/** The inbox's preview of one of our messages (as the panel and the bot set it). */
export function contentPreview(content: MessageContent) {
  if (content.type === 'text') return content.body
  if (content.type === 'media') {
    return content.caption || (content.kind === 'image' ? '📷 Foto' : `📄 ${content.filename}`)
  }
  if (content.type === 'interactive') {
    const body = content.interactive.body as { text?: string } | undefined
    return body?.text ?? ''
  }
  return ''
}

/** Why the bot stepped aside when the store wrote on its phone. */
export const PHONE_HANDOFF = 'A loja respondeu pelo celular.'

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

/**
 * The same text sent from the phone to this many customers within a couple
 * of minutes is a broadcast list (or a promotion pasted around): shown, but
 * nobody taking the conversations over.
 */
export const BROADCAST_AT = 3
/** Shorter texts ("Ok!", "Bom dia!") are a person's even when repeated. */
export const BROADCAST_MIN_LENGTH = 20
