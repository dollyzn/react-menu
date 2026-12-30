import { DateTime } from 'luxon'
import type { CopilotCache } from '#attendant/copilot'
import type { ModelMessage } from 'ai'
import { BaseModel, belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import Store from '#models/store'
import type { CartLine } from '#attendant/cart'

export const ConversationState = {
  /** The attendant answers. */
  BOT: 'bot',
  /** A person took over until `humanUntil`: the bot keeps quiet. */
  HUMAN: 'human',
} as const
export type ConversationState = (typeof ConversationState)[keyof typeof ConversationState]

const json = (value: unknown) => JSON.stringify(value ?? [])

/**
 * A customer talking to a store's number (ADR 0030), one per store and
 * phone: the bot's state, the service window, the cart being built and the
 * AI's last turns.
 */
export default class WhatsAppConversation extends BaseModel {
  static table = 'whatsapp_conversations'

  @column({ isPrimary: true })
  declare id: string

  @column()
  declare storeId: string

  /** Normalized, with the ninth digit (as orders keep it). */
  @column()
  declare phone: string

  /** Meta's id, to answer to. */
  @column()
  declare waId: string

  @column()
  declare profileName: string | null

  @column()
  declare state: ConversationState

  @column.dateTime()
  declare humanUntil: DateTime | null

  @column()
  declare handoffReason: string | null

  /** The customer's last message: the 24-hour window runs from it. */
  @column.dateTime()
  declare lastInboundAt: DateTime

  /** When we received the customer's last new message (our clock, like `seenAt`): unread. */
  @column.dateTime()
  declare lastReceivedAt: DateTime | null

  @column()
  declare lastText: string | null

  @column({ prepare: json })
  declare cart: CartLine[]

  /** Grows with every change to the cart: the summary's buttons name the version they confirm. */
  @column()
  declare cartVersion: number

  @column({ prepare: json })
  declare aiMessages: ModelMessage[]

  @column.dateTime()
  declare busyUntil: DateTime | null

  /** The latest message in or out: the inbox's order. */
  @column.dateTime()
  declare lastMessageAt: DateTime | null

  /** Who wrote `lastText`. */
  @column()
  declare lastFrom: 'customer' | 'bot' | 'staff' | null

  /** Who of the team wrote the last message (when `lastFrom` is 'staff'). */
  @column()
  declare lastAuthorId: string | null

  /** Pipo's last reading of the conversation (`#attendant/copilot`) and what it read. */
  @column({ prepare: (value: unknown) => (value ? JSON.stringify(value) : null) })
  declare copilot: CopilotCache | null

  /** Someone of the store opened it after this. */
  @column.dateTime()
  declare seenAt: DateTime | null

  /**
   * The customer's first message nobody of the team answered while a person
   * has it (the bot handing over, or the customer writing to a person); a
   * reply that went, or the store's phone answering, clears it.
   */
  @column.dateTime()
  declare waitingSince: DateTime | null

  /** The team took it off the inbox; the customer's next message brings it back. */
  @column.dateTime()
  declare archivedAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @belongsTo(() => Store)
  declare store: BelongsTo<typeof Store>

  /** A person has it now (a pause past its time is over). */
  humanNow(now = DateTime.now()) {
    return this.state === ConversationState.HUMAN && (!this.humanUntil || this.humanUntil > now)
  }

  /** The customer waits for a person: a person has it and nobody of the team answered yet. */
  waitingNow(now = DateTime.now()) {
    return this.humanNow(now) && this.waitingSince !== null
  }

  /** Free replies are allowed until 24 hours after the customer's last message. */
  windowOpen(now = DateTime.now()) {
    return this.lastInboundAt.plus({ hours: 24 }) > now
  }
}
