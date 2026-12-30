import { DateTime } from 'luxon'
import { BaseModel, column } from '@adonisjs/lucid/orm'

export const InboundStatus = {
  PENDING: 'pending',
  HANDLED: 'handled',
  /** Not for the bot: it was paused or off when the message came. */
  IGNORED: 'ignored',
} as const
export type InboundStatus = (typeof InboundStatus)[keyof typeof InboundStatus]

export type InboundType = 'text' | 'audio' | 'image' | 'button' | 'other'

/** A customer's message to a store's number (ADR 0030), once per wamid. */
export default class WhatsAppInboundMessage extends BaseModel {
  static table = 'whatsapp_inbound_messages'

  @column({ isPrimary: true })
  declare id: number

  @column()
  declare storeId: string

  @column()
  declare conversationId: string

  @column()
  declare wamid: string

  @column()
  declare type: InboundType

  /** Typed text, a button's label, a photo's caption, or an audio's transcript. */
  @column()
  declare text: string | null

  @column()
  declare buttonId: string | null

  @column()
  declare mediaId: string | null

  /** The message it quotes (a reply on WhatsApp): its wamid, ours or the customer's. */
  @column()
  declare replyToWamid: string | null

  @column()
  declare status: InboundStatus

  /** Why its audio or photo couldn't be kept (`too_large`, `failed`); null when kept or none. */
  @column()
  declare mediaProblem: 'too_large' | 'failed' | null

  /** When the customer wrote it (Meta's time); null for rows from before it was kept. */
  @column.dateTime()
  declare sentAt: DateTime | null

  /** When they last edited it (`text` is what it says now), or deleted it (its words stay for the team). */
  @column.dateTime()
  declare editedAt: DateTime | null

  @column.dateTime()
  declare deletedAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime
}
