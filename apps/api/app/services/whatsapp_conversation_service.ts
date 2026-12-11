import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import type {
  WhatsAppAttendantPeriod,
  WhatsAppAttendantStatus,
  WhatsAppConversationDetail,
  WhatsAppConversationMessage,
  WhatsAppConversationSummary,
} from '@react-menu/contracts'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { maskPhone } from '#helpers/phone'
import type Store from '#models/store'
import WhatsAppConversation, { ConversationState } from '#models/whatsapp_conversation'
import WhatsAppConversationRepository from '#repositories/whatsapp_conversation_repository'
import WhatsAppAttendantService, { HUMAN_HOURS } from '#services/whatsapp_attendant_service'
import AssistantModels from '#assistant/models'
import { usageCost } from '#assistant/pricing'
import { unitsIn } from '#attendant/cart'
import Transcriber from '#attendant/transcriber'

/** The text a reply showed the customer (a button message's body). */
function replyText(content: unknown) {
  const value = content as {
    type?: string
    body?: string
    interactive?: { body?: { text?: string } }
  }
  if (value?.type === 'text') return value.body ?? ''
  if (value?.type === 'interactive') return value.interactive?.body?.text ?? ''
  return ''
}

/**
 * The store's WhatsApp conversations for the front of house (ADR 0030):
 * the list, one with its messages, and pausing or resuming the bot in it.
 * Also the attendant's numbers for the managers' settings.
 */
@inject()
export default class WhatsAppConversationService {
  constructor(
    private conversations: WhatsAppConversationRepository,
    private attendant: WhatsAppAttendantService,
    private models: AssistantModels,
    private transcriber: Transcriber
  ) {}

  summary(conversation: WhatsAppConversation): WhatsAppConversationSummary {
    const human = conversation.humanNow()
    return {
      id: conversation.id,
      name: conversation.profileName,
      phone: maskPhone(conversation.phone),
      state: human ? 'human' : 'bot',
      humanUntil: human ? (conversation.humanUntil?.toISO() ?? null) : null,
      handoffReason: human ? conversation.handoffReason : null,
      lastText: conversation.lastText,
      lastInboundAt: conversation.lastInboundAt.toISO()!,
      windowEndsAt: conversation.lastInboundAt.plus({ hours: 24 }).toISO()!,
      cartUnits: unitsIn(conversation.cart ?? []),
    }
  }

  async list(storeId: string, humanOnly = false) {
    const rows = await this.conversations.listInStore(storeId, { humanOnly })
    return rows.map((row) => this.summary(row))
  }

  async detail(storeId: string, id: string): Promise<WhatsAppConversationDetail> {
    const conversation = await this.conversations.findInStore(storeId, id)
    const { inbound, outbound } = await this.conversations.messagesInStore(storeId, conversation)
    const messages: WhatsAppConversationMessage[] = [
      ...inbound.map((row) => ({
        id: `in-${row.id}`,
        from: 'customer' as const,
        text: row.text ?? (row.type === 'audio' ? '(áudio)' : '(mensagem sem texto)'),
        audio: row.type === 'audio',
        at: row.createdAt.toISO()!,
      })),
      ...outbound.map((row) => ({
        id: `out-${row.id}`,
        from: 'bot' as const,
        text: replyText(row.content),
        audio: false,
        at: row.createdAt.toISO()!,
      })),
    ]
      .sort((a, b) => a.at.localeCompare(b.at))
      .slice(-50)
    return {
      ...this.summary(conversation),
      messages,
      chatLink: `https://wa.me/${conversation.waId}`,
    }
  }

  /** A person takes it: the bot keeps quiet for a while. Repeating it is harmless. */
  async pause(storeId: string, id: string) {
    const conversation = await this.conversations.findInStore(storeId, id)
    if (!conversation.humanNow()) {
      conversation.state = ConversationState.HUMAN
      conversation.handoffReason = 'Pausado pela equipe.'
    }
    conversation.humanUntil = DateTime.now().plus({ hours: HUMAN_HOURS })
    await conversation.save()
    return this.summary(conversation)
  }

  /** The bot answers again (its next message). Repeating it is harmless. */
  async resume(storeId: string, id: string) {
    const conversation = await this.conversations.findInStore(storeId, id)
    conversation.state = ConversationState.BOT
    conversation.humanUntil = null
    conversation.handoffReason = null
    await conversation.save()
    return this.summary(conversation)
  }

  /** The managers' view: the models, the audios and how much it was used. */
  async status(store: Store): Promise<WhatsAppAttendantStatus> {
    const { models, defaultModel } = this.models.choices(store)
    const now = DateTime.now().setZone(BUSINESS_TIMEZONE)
    // One after the other: inside a transaction they share one connection.
    const today = await this.#period(store, now.startOf('day'))
    const month = await this.#period(store, now.startOf('month'))
    return {
      aiAvailable: models.length > 0,
      models: models.map((model) => ({ id: model.id, name: model.name })),
      defaultModel,
      transcription: this.transcriber.providerFor(store),
      dailyLimit: this.attendant.dailyLimit(),
      today,
      month,
    }
  }

  async #period(store: Store, since: DateTime): Promise<WhatsAppAttendantPeriod> {
    const rows = await db
      .from('whatsapp_bot_usages')
      .where('store_id', store.id)
      .where('created_at', '>=', since.toJSDate())
      .groupBy('kind', 'model')
      .select('kind', 'model')
      .count('* as total')
      .sum('input_tokens as input')
      .sum('output_tokens as output')
      .sum('reasoning_tokens as reasoning')
      .sum('cache_read_tokens as cached')
      .sum('cache_write_tokens as written')
    let cost: number | null = null
    let partial = false
    let turns = 0
    let audios = 0
    for (const row of rows) {
      const count = Number(row.total)
      if (row.kind === 'transcription') {
        audios += count
        continue
      }
      turns += count
      const tokens = {
        input: Number(row.input ?? 0),
        output: Number(row.output ?? 0),
        reasoning: Number(row.reasoning ?? 0),
        cachedInput: Number(row.cached ?? 0),
      }
      const value = usageCost(
        row.model,
        tokens,
        Number(row.written ?? 0),
        store.assistantModels ?? []
      )
      if (value === null) partial ||= tokens.input + tokens.output > 0
      else cost = (cost ?? 0) + value
    }
    return { turns, audios, cost, partial }
  }
}
