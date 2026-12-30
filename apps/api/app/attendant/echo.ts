import type { DateTime } from 'luxon'
import type { MessageContent } from '#models/whatsapp_message'
import type { InboundType } from '#models/whatsapp_inbound_message'
import type { EchoContent, EchoMessage, InboundMessage } from '#whatsapp/webhook'
import { isSilent, previewOf } from '#attendant/inbound'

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

/** An edit or a deletion of a message sent before. */
export type MessageChange = Extract<EchoAction, { action: 'edit' | 'revoke' }>

export const DELETED_TEXT = '🚫 Mensagem apagada'

export function echoAction(echo: EchoMessage): EchoAction {
  if (echo.type === 'revoke' || echo.type === 'edit') return changeOf(echo) ?? { action: 'ignore' }
  // Reactions and system notices aren't messages in the thread.
  if (isSilent(echo.type)) return { action: 'ignore' }
  return { action: 'new', text: echoText(echo) }
}

/** The edit or deletion a webhook message is, the store's or the customer's; null for any other. */
export function changeOf(
  message: Pick<EchoMessage | InboundMessage, 'type' | 'edit' | 'revoke'>
): MessageChange | null {
  if (message.type === 'revoke') {
    const original = message.revoke?.original_message_id
    return original ? { action: 'revoke', original } : null
  }
  if (message.type !== 'edit') return null
  const original = message.edit?.original_message_id
  const edited = message.edit?.message
  return original && edited ? { action: 'edit', original, message: edited } : null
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
 * deleted, it reads "Mensagem apagada" for good (`was` keeps its words for
 * the team); edited, a text takes the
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
      was: (content.type === 'text' ? content.body : contentPreview(content)).slice(0, MAX_TEXT),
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

/** What an edit or a deletion can change of a customer's message. */
export type ChangeableInbound = {
  type: InboundType
  text: string | null
  editedAt: DateTime | null
  deletedAt: DateTime | null
}

/**
 * What changes in a customer's message once they edited or deleted it at
 * `at`: a text takes the new words, a photo the new caption; a deleted one
 * is only marked (the team still reads it). Null when nothing changes.
 */
export function changedInbound(
  row: ChangeableInbound,
  change: MessageChange,
  at: DateTime
): Partial<ChangeableInbound> | null {
  if (row.deletedAt) return null
  if (change.action === 'revoke') return { deletedAt: at }
  if (row.type !== 'text' && row.type !== 'image') return null
  const message = editedMessage(change.message)
  if (!message) return null
  const text =
    row.type === 'text'
      ? (message.text?.body?.slice(0, MAX_TEXT) ?? row.text)
      : (captionOf(message)?.slice(0, 2000) ?? null)
  return text === row.text ? null : { text, editedAt: at }
}

/** The inbox's preview of a customer's message as it is now: a heard audio shows its words. */
export function inboundPreview(row: ChangeableInbound) {
  if (row.deletedAt) return DELETED_TEXT
  return row.type === 'audio' && row.text ? `🎤 ${row.text}`.slice(0, 300) : previewOf(row)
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
