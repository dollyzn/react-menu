import { DateTime } from 'luxon'
import { BaseModel, belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import type { AssistantFeedbackSnapshot } from '@react-menu/contracts'
import type AssistantFeedbackRating from '#enums/assistant_feedback_rating'
import type AssistantFeedbackReason from '#enums/assistant_feedback_reason'
import type AssistantFeedbackStatus from '#enums/assistant_feedback_status'
import Store from '#models/store'
import User from '#models/user'

const json = <T>(fallback: T) => ({
  prepare: (value: T | null) => (value === null ? null : JSON.stringify(value ?? fallback)),
})

/** A 👍/👎 on one of Pipo's answers (see the migration). */
export default class AssistantFeedback extends BaseModel {
  static table = 'assistant_feedback'

  @column({ isPrimary: true })
  declare id: string

  @column()
  declare storeId: string

  @column()
  declare userId: string | null

  @column()
  declare conversationId: string | null

  @column()
  declare messageId: string

  @column()
  declare rating: AssistantFeedbackRating

  @column(json<AssistantFeedbackReason[]>([]))
  declare reasons: AssistantFeedbackReason[]

  @column()
  declare comment: string | null

  /** The question and the answer (null after 180 days or once the conversation is deleted). */
  @column(json<AssistantFeedbackSnapshot | null>(null))
  declare snapshot: AssistantFeedbackSnapshot | null

  /** When the snapshot was taken: kept 180 days from it. */
  @column.dateTime()
  declare snapshotAt: DateTime | null

  @column()
  declare model: string | null

  @column()
  declare effort: string | null

  @column()
  declare page: string | null

  @column()
  declare promptVersion: string | null

  @column(json<string[]>([]))
  declare tools: string[]

  @column()
  declare status: AssistantFeedbackStatus

  @column()
  declare reviewNote: string | null

  @column()
  declare reviewedById: string | null

  @column.dateTime()
  declare reviewedAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @belongsTo(() => Store)
  declare store: BelongsTo<typeof Store>

  @belongsTo(() => User)
  declare user: BelongsTo<typeof User>

  @belongsTo(() => User, { foreignKey: 'reviewedById' })
  declare reviewedBy: BelongsTo<typeof User>
}
