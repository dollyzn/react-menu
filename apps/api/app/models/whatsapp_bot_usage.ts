import { DateTime } from 'luxon'
import { BaseModel, column } from '@adonisjs/lucid/orm'

export type BotUsageKind = 'chat' | 'transcription'

/** One AI turn or transcription of the WhatsApp attendant (ADR 0030), with its tokens. */
export default class WhatsAppBotUsage extends BaseModel {
  static table = 'whatsapp_bot_usages'

  @column({ isPrimary: true })
  declare id: number

  @column()
  declare storeId: string

  @column()
  declare conversationId: string | null

  @column()
  declare kind: BotUsageKind

  /** "provider:model", as the store's model choices name it. */
  @column()
  declare model: string

  @column()
  declare inputTokens: number

  @column()
  declare outputTokens: number

  @column()
  declare reasoningTokens: number

  @column()
  declare cacheReadTokens: number

  @column()
  declare cacheWriteTokens: number

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime
}
