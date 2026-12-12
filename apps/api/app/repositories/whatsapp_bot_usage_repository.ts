import db from '@adonisjs/lucid/services/db'
import type { DateTime } from 'luxon'
import WhatsAppBotUsage, { type BotUsageKind } from '#models/whatsapp_bot_usage'

/** What the attendant spent (ADR 0030): AI turns and heard audios, always by store. */
export default class WhatsAppBotUsageRepository {
  /** A turn or a transcript starts counting (its tokens are set once known). */
  async startInStore(
    storeId: string,
    input: { conversationId: string; kind: BotUsageKind; model: string }
  ) {
    return await WhatsAppBotUsage.create({
      storeId,
      ...input,
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    })
  }

  /** How many of a kind since then: the store's and the conversation's. */
  async countSinceInStore(
    storeId: string,
    conversationId: string,
    kind: BotUsageKind,
    since: DateTime
  ) {
    const [row] = await db
      .from('whatsapp_bot_usages')
      .where({ store_id: storeId, kind })
      .where('created_at', '>=', since.toJSDate())
      .select(
        db.raw('count(*)::int as store'),
        db.raw('count(*) filter (where conversation_id = ?)::int as phone', [conversationId])
      )
    return { store: Number(row?.store ?? 0), phone: Number(row?.phone ?? 0) }
  }

  /** The store's usage since then, per kind and model, with its tokens. */
  async totalsSinceInStore(storeId: string, since: DateTime) {
    const rows = await db
      .from('whatsapp_bot_usages')
      .where('store_id', storeId)
      .where('created_at', '>=', since.toJSDate())
      .groupBy('kind', 'model')
      .select('kind', 'model')
      .count('* as total')
      .sum('input_tokens as input')
      .sum('output_tokens as output')
      .sum('reasoning_tokens as reasoning')
      .sum('cache_read_tokens as cached')
      .sum('cache_write_tokens as written')
    return rows.map((row) => ({
      kind: row.kind as BotUsageKind,
      model: row.model as string,
      count: Number(row.total),
      tokens: {
        input: Number(row.input ?? 0),
        output: Number(row.output ?? 0),
        reasoning: Number(row.reasoning ?? 0),
        cachedInput: Number(row.cached ?? 0),
      },
      written: Number(row.written ?? 0),
    }))
  }
}
