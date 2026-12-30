import type { InboundType } from '#models/whatsapp_inbound_message'
import type { InboundMessage } from '#whatsapp/webhook'
import type { StoreFacts } from '#attendant/replies'

/**
 * A customer's WhatsApp message as the attendant keeps it (ADR 0030), and
 * the little texts made of it: the inbox's previews, the order's name, the
 * store's state for the model. Pure.
 */

/** What a webhook message is, for the inbound row. */
export function inboundOf(message: InboundMessage): {
  type: InboundType
  text: string | null
  buttonId: string | null
  mediaId: string | null
} {
  if (message.type === 'text') {
    return { type: 'text', text: message.text?.body ?? '', buttonId: null, mediaId: null }
  }
  if (message.type === 'interactive') {
    const reply = message.interactive?.button_reply ?? message.interactive?.list_reply
    return {
      type: 'button',
      text: reply?.title ?? null,
      buttonId: reply?.id ?? null,
      mediaId: null,
    }
  }
  if (message.type === 'button') {
    return { type: 'text', text: message.button?.text ?? '', buttonId: null, mediaId: null }
  }
  if (message.type === 'audio' && message.audio?.id) {
    return { type: 'audio', text: null, buttonId: null, mediaId: message.audio.id }
  }
  if (message.type === 'image' && message.image?.id) {
    const caption = message.image.caption?.trim().slice(0, 2000) || null
    return { type: 'image', text: caption, buttonId: null, mediaId: message.image.id }
  }
  return { type: 'other', text: null, buttonId: null, mediaId: null }
}

/**
 * Webhook message types the attendant neither answers nor shows: they aren't
 * the customer talking. An edit or a deletion changes the message it names
 * (`changeOf` in `#attendant/echo`), it is never a message of its own.
 */
const SILENT_TYPES = new Set(['reaction', 'system', 'ephemeral', 'edit', 'revoke'])
/** The same, when Meta tells them only as `unsupported`. */
const SILENT_UNSUPPORTED = new Set(['edit', 'reaction', 'pin', 'keep_in_chat', 'poll_update'])

export const isSilent = (type: string, unsupported?: string) =>
  SILENT_TYPES.has(type) || (type === 'unsupported' && SILENT_UNSUPPORTED.has(unsupported ?? ''))

/** The inbox's preview of a customer's message. */
export function previewOf(inbound: { type: InboundType; text: string | null }) {
  if (inbound.type === 'audio') return '🎤 Áudio'
  if (inbound.type === 'image') return `📷 ${inbound.text ?? 'Foto'}`.slice(0, 300)
  if (inbound.type === 'other') return '📎 Mensagem'
  return inbound.text?.slice(0, 300) ?? null
}

export const firstName = (name: string | null) => name?.trim().split(/\s+/)[0] || null

/** The order's name: the WhatsApp profile's, when it has one worth the name. */
export function customerName(profile: string | null) {
  const name = profile?.replace(/\s+/g, ' ').trim().slice(0, 80) ?? ''
  return name.length >= 2 ? name : 'Cliente WhatsApp'
}

/** "aberta até hoje às 22:00" / "fechada, abre sábado às 10:00", for the model's context. */
export function storeStatus(facts: StoreFacts) {
  if (facts.isOpen) return facts.closesAt ? `aberta até ${facts.closesAt}` : 'aberta'
  return facts.opensAt ? `fechada, abre ${facts.opensAt}` : 'fechada'
}

/** What a reply says, for the inbox's preview. */
export function replyPreview(reply: { type: string; body?: string; interactive?: unknown }) {
  if (reply.type === 'text') return reply.body ?? ''
  const interactive = reply.interactive as { body?: { text?: string } } | undefined
  return interactive?.body?.text ?? ''
}
