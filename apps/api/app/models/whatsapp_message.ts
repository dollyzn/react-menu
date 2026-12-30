import { DateTime } from 'luxon'
import { BaseModel, belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import Order from '#models/order'
import Store from '#models/store'
import User from '#models/user'

/** Template with its parameters (named body ones, plus the URL button's suffix). */
export type TemplateContent = {
  type: 'template'
  name: string
  /** Body parameters by name. */
  params: Record<string, string>
  /** The URL button's dynamic part, when the template has one. */
  urlSuffix?: string
}

/**
 * A reply to a message of the conversation (WhatsApp's quote): its wamid,
 * sent as `context.message_id`, and its id in the panel (`in-<n>`/`out-<id>`).
 */
export type ReplyTo = { wamid: string; id: string }

/** Free text: only inside the customer service window (the customer wrote to us). */
export type TextContent = { type: 'text'; body: string; replyTo?: ReplyTo } & PhoneChange

/**
 * Changed on the store's phone (coexistence's echoes): when, in Meta's
 * Unix seconds (an older change arriving late is left out; Meta tells no
 * finer time, so two in the same second keep the one applied last), and
 * whether it was deleted (nothing changes it after that) and what it said
 * then (`was`), for the team.
 */
export type PhoneChange = {
  changedAt?: number
  deleted?: boolean
  was?: string
  pauseBefore?: PauseState
}

/**
 * The bot's pause before a message from the store's phone changed it: put
 * back when that message turns out to be the app's own greeting.
 */
export type PauseState = {
  state: 'bot' | 'human'
  humanUntil: string | null
  handoffReason: string | null
}

/** A login code (authentication template), sent in the request; the code itself is never kept. */
export type CodeContent = { type: 'code'; name: string }

/**
 * Buttons, a list, a link button or a carousel (ADR 0030): Graph's
 * `interactive` object, inside the window too. `menu`: the menu with its
 * pages (a carousel, or the one page on top), not sent twice in a row.
 */
export type InteractiveContent = {
  type: 'interactive'
  interactive: Record<string, unknown>
  menu?: boolean
}

/**
 * A photo or document a person of the store sent from Conversas: uploaded
 * to the number's media first (`mediaId`, kept by Meta 30 days), our copy
 * in `whatsapp_attachments`. Inside the window, like free text.
 */
export type MediaContent = {
  type: 'media'
  kind: 'image' | 'document'
  mediaId: string
  mimeType: string
  filename: string
  caption: string | null
  /** A page of the menu (1-based) the attendant sent, not a file of the store's. */
  menuPage?: number
  replyTo?: ReplyTo
} & PhoneChange

export type MessageContent =
  TemplateContent | TextContent | CodeContent | InteractiveContent | MediaContent

export const MessageKind = {
  /** The answer to "Quero acompanhar meu pedido": the order laid out, or none found (ADR 0025). */
  ORDER_FOLLOW: 'order_follow',
  /** Messages of earlier versions (the "received" template), kept in the log. */
  ORDER_RECEIVED: 'order_received',
  ORDER_PREPARING: 'order_preparing',
  ORDER_READY: 'order_ready',
  ORDER_COMPLETED: 'order_completed',
  ORDER_CANCELLED: 'order_cancelled',
  LOGIN_CODE: 'login_code',
  LOGIN_REPLY: 'login_reply',
  /** The attendant's answers in a conversation (ADR 0030). */
  CHAT_REPLY: 'chat_reply',
  /** A person of the store answering from the panel's Conversas. */
  STAFF_REPLY: 'staff_reply',
  /**
   * The store wrote from the WhatsApp Business app on its phone
   * (coexistence's echoes): recorded, never sent by us.
   */
  PHONE_REPLY: 'phone_reply',
} as const
export type MessageKind = (typeof MessageKind)[keyof typeof MessageKind]

/** Messages of a conversation (ADR 0030): Conversas shows them, the tab's log doesn't. */
export const CONVERSATION_KINDS: MessageKind[] = [
  MessageKind.CHAT_REPLY,
  MessageKind.STAFF_REPLY,
  MessageKind.PHONE_REPLY,
]

/**
 * queued → sent → delivered → read, or failed; skipped: never sent (the
 * template wasn't approved, notices were turned off, the number broke).
 */
export const MessageStatus = {
  QUEUED: 'queued',
  SENT: 'sent',
  DELIVERED: 'delivered',
  READ: 'read',
  FAILED: 'failed',
  SKIPPED: 'skipped',
} as const
export type MessageStatus = (typeof MessageStatus)[keyof typeof MessageStatus]

/** Status webhooks may arrive out of order: never move backwards. */
const RANK: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3 }
export function isAfter(next: string, current: string) {
  if (current === MessageStatus.FAILED || current === MessageStatus.SKIPPED) return false
  // A late "failed" never undoes a message the customer already got.
  if (next === MessageStatus.FAILED) {
    return current === MessageStatus.QUEUED || current === MessageStatus.SENT
  }
  return (RANK[next] ?? -1) > (RANK[current] ?? -1)
}

/** One message we send through a store's number, at most once per `dedupKey`. */
export default class WhatsAppMessage extends BaseModel {
  static table = 'whatsapp_messages'

  @column({ isPrimary: true })
  declare id: string

  @column()
  declare storeId: string

  @column()
  declare orderId: string | null

  /** A reply in a conversation (ADR 0030). */
  @column()
  declare conversationId: string | null

  /** A person of the store wrote it (not the bot). */
  @column()
  declare sentById: string | null

  @belongsTo(() => User, { foreignKey: 'sentById' })
  declare sentBy: BelongsTo<typeof User>

  @column()
  declare kind: MessageKind

  @column()
  declare dedupKey: string

  @column()
  declare to: string

  @column({ prepare: (value: MessageContent) => JSON.stringify(value) })
  declare content: MessageContent

  @column()
  declare wamid: string | null

  @column()
  declare status: MessageStatus

  @column()
  declare errorCode: number | null

  @column()
  declare errorTitle: string | null

  @column.dateTime()
  declare sentAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @belongsTo(() => Store)
  declare store: BelongsTo<typeof Store>

  @belongsTo(() => Order)
  declare order: BelongsTo<typeof Order>
}
