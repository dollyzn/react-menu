import type { WhatsAppConversationMessage } from '@react-menu/contracts'
import { DateTime } from 'luxon'
import type WhatsAppInboundMessage from '#models/whatsapp_inbound_message'
import type WhatsAppMessage from '#models/whatsapp_message'
import { MessageKind, MessageStatus, type MessageContent } from '#models/whatsapp_message'
import { DELETED_TEXT } from '#attendant/echo'
import { MEDIA_RETENTION_DAYS, mediaState } from '#attendant/media_state'
import { sendFailure } from '#whatsapp/errors'

/**
 * How Conversas shows a conversation's messages (ADR 0030): the customer's
 * rows and ours as the panel's messages, with the quotes between them.
 * Pure: the service loads the rows and which files are kept.
 */

/** What one of our replies showed: its text, buttons, link, the menu's picture or its pages. */
export function replyParts(content: MessageContent | null) {
  const empty = {
    text: '',
    buttons: [] as string[],
    link: null,
    replyTo: null as WhatsAppConversationMessage['replyTo'],
    list: null as WhatsAppConversationMessage['list'],
    menuImage: false,
    menuPage: null as number | null,
    menuCards: null as WhatsAppConversationMessage['menuCards'],
  }
  if (!content) return empty
  if (content.type === 'text') return { ...empty, text: content.body }
  if (content.type === 'media') {
    return { ...empty, text: content.caption ?? '', menuPage: content.menuPage ?? null }
  }
  if (content.type !== 'interactive') return empty
  type Link = { display_text?: string; url?: string }
  const interactive = content.interactive as {
    type?: string
    header?: { type?: string }
    body?: { text?: string }
    action?: {
      buttons?: { reply?: { title?: string } }[]
      parameters?: Link
      cards?: { action?: { parameters?: Link } }[]
      button?: string
      sections?: { rows?: { title?: string }[] }[]
    }
  }
  if (interactive.type === 'list') {
    return {
      ...empty,
      text: interactive.body?.text ?? '',
      list: {
        label: interactive.action?.button ?? 'Ver opções',
        rows: (interactive.action?.sections ?? []).flatMap((section) =>
          (section.rows ?? []).map((row) => row.title ?? '')
        ),
      },
    }
  }
  // The menu's pages in a carousel: the page of each card, its link under every one.
  if (interactive.type === 'carousel') {
    const cards = interactive.action?.cards ?? []
    const link = cards[0]?.action?.parameters
    return {
      ...empty,
      text: interactive.body?.text ?? '',
      menuCards: {
        pages: cards.length,
        label: link?.display_text ?? 'Ver cardápio',
        url: link?.url ?? '',
      },
    }
  }
  return {
    ...empty,
    text: interactive.body?.text ?? '',
    buttons: (interactive.action?.buttons ?? []).map((button) => button.reply?.title ?? ''),
    link:
      interactive.type === 'cta_url' && interactive.action?.parameters?.url
        ? {
            label: interactive.action.parameters.display_text ?? 'Abrir',
            url: interactive.action.parameters.url,
          }
        : null,
    menuImage: interactive.header?.type === 'image',
  }
}

export function inboundMessage(
  row: WhatsAppInboundMessage,
  kept: Set<number>,
  canHear: boolean,
  now: DateTime
): WhatsAppConversationMessage {
  let media: WhatsAppConversationMessage['media'] = null
  if (row.type === 'audio' || row.type === 'image') {
    const has = kept.has(row.id)
    media = {
      kind: row.type,
      name: null,
      path: has
        ? `stores/${row.storeId}/conversations/${row.conversationId}/media/${row.id}`
        : null,
      ...mediaState({
        kind: row.type,
        kept: has,
        problem: row.mediaProblem,
        text: row.text,
        ageMinutes: now.diff(row.createdAt, 'minutes').minutes,
        retentionDays: MEDIA_RETENTION_DAYS,
        canHear,
      }),
    }
  }
  return {
    error: null,
    id: `in-${row.id}`,
    from: 'customer',
    author: null,
    fromPhone: false,
    // An audio: its transcript (empty while it is heard); a photo: its caption.
    text: row.text ?? (media ? '' : 'Mensagem que o atendimento não lê'),
    audio: row.type === 'audio',
    tapped: row.type === 'button',
    edited: row.editedAt !== null,
    deleted: row.deletedAt !== null,
    buttons: [],
    link: null,
    replyTo: null,
    list: null,
    menuImage: false,
    menuPage: null,
    menuCards: null,
    media,
    status: null,
    at: row.createdAt.toISO()!,
  }
}

/**
 * A file the store sent: served from our copy while it is kept (`files`);
 * none yet is "on its way" (saved right after the send), none after the
 * retention is gone for good.
 */
function sentFile(row: WhatsAppMessage, files: Set<string>, now: DateTime) {
  const content = row.content
  if (content.type !== 'media' || content.menuPage) return null
  const has = files.has(row.id)
  const expired = !has && now.diff(row.createdAt, 'days').days >= MEDIA_RETENTION_DAYS
  return {
    kind: content.kind,
    name: content.filename,
    path: has
      ? `stores/${row.storeId}/conversations/${row.conversationId}/attachments/${row.id}`
      : null,
    problem: expired ? ('expired' as const) : null,
    transcript: null,
  }
}

/** Edited or deleted on the store's phone: a deleted one shows what it said (older rows didn't keep it). */
function changeOnPhone(content: MessageContent) {
  const deleted = 'deleted' in content && content.deleted === true
  const edited = !deleted && 'changedAt' in content && content.changedAt !== undefined
  return deleted ? { edited, deleted, text: content.was ?? '' } : { edited, deleted }
}

/** Who wrote a message sent from the WhatsApp Business app (coexistence). */
export const PHONE_AUTHOR = 'Celular da loja'

export function outboundMessage(
  row: WhatsAppMessage,
  files = new Set<string>(),
  now = DateTime.now()
): WhatsAppConversationMessage {
  const phone = row.kind === MessageKind.PHONE_REPLY
  const staff = phone || row.kind === MessageKind.STAFF_REPLY
  const lost = row.status === MessageStatus.FAILED || row.status === MessageStatus.SKIPPED
  return {
    media: sentFile(row, files, now),
    error: lost ? sendFailure(row.errorCode, row.errorTitle) : null,
    id: `out-${row.id}`,
    from: staff ? 'staff' : 'bot',
    author: phone ? PHONE_AUTHOR : staff ? (row.sentBy?.name ?? 'Equipe') : null,
    fromPhone: phone,
    ...replyParts(row.content),
    ...changeOnPhone(row.content),
    audio: false,
    tapped: false,
    status: row.status,
    at: row.createdAt.toISO()!,
  }
}

/** Who quotes which message (panel ids): the team's from the content, the customer's by wamid. */
export type Quoted = { id: string } | { wamid: string }

export function quotesOf(inbound: WhatsAppInboundMessage[], outbound: WhatsAppMessage[]) {
  const byWamid = new Map<string, string>()
  for (const row of inbound) byWamid.set(row.wamid, `in-${row.id}`)
  for (const row of outbound) if (row.wamid) byWamid.set(row.wamid, `out-${row.id}`)
  const quotes = new Map<string, Quoted>()
  for (const row of inbound) {
    if (!row.replyToWamid) continue
    const id = byWamid.get(row.replyToWamid)
    quotes.set(`in-${row.id}`, id ? { id } : { wamid: row.replyToWamid })
  }
  for (const row of outbound) {
    const content = row.content
    if ((content.type === 'text' || content.type === 'media') && content.replyTo) {
      quotes.set(`out-${row.id}`, { id: content.replyTo.id })
    }
  }
  return quotes
}

/** A quoted message of ours that isn't a conversation's (an order notice, the login), by kind. */
export function noticeQuote(kind: MessageKind) {
  const text = kind.startsWith('login_') ? '🔑 Acesso pelo WhatsApp' : '🔔 Aviso do pedido'
  return { id: null, from: 'bot' as const, author: null, text }
}

/** What a quoted message shows on top of its reply: who and a piece of it (never a deleted one's words). */
export function quotePreview(message: WhatsAppConversationMessage, customer: string | null) {
  const text = message.deleted
    ? DELETED_TEXT
    : message.text ||
      (message.media?.kind === 'audio'
        ? '🎤 Áudio'
        : message.media?.kind === 'image'
          ? '📷 Foto'
          : message.media?.kind === 'document'
            ? `📄 ${message.media.name ?? 'Documento'}`
            : message.menuCards || message.menuPage
              ? '📋 Cardápio'
              : 'Mensagem')
  return {
    id: message.id,
    from: message.from,
    author: message.from === 'customer' ? customer : message.author,
    text: text.slice(0, 160),
  }
}

/**
 * Each reply with the message it quotes: an order notice or the login by
 * kind, one not listed any more "Mensagem anterior".
 */
export function withQuotes(
  messages: WhatsAppConversationMessage[],
  quotes: Map<string, Quoted>,
  notices: Map<string, MessageKind>,
  customer: string | null
) {
  const byId = new Map(messages.map((message) => [message.id, message]))
  return messages.map((message) => {
    const ref = quotes.get(message.id)
    if (!ref) return message
    const quoted = 'id' in ref ? byId.get(ref.id) : undefined
    const notice = 'wamid' in ref ? notices.get(ref.wamid) : undefined
    return {
      ...message,
      replyTo: quoted
        ? quotePreview(quoted, customer)
        : notice
          ? noticeQuote(notice)
          : { id: null, from: null, author: null, text: 'Mensagem anterior' },
    }
  })
}
