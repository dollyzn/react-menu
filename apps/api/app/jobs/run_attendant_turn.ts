import { inject } from '@adonisjs/core'
import { exponentialBackoff } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'
import AppJob from '#jobs/app_job'
import { TURN_TIMING } from '#attendant/turn_timing'
import WhatsAppConversationRepository from '#repositories/whatsapp_conversation_repository'
import WhatsAppAttendantService from '#services/whatsapp_attendant_service'

/** `storeId` is missing only in jobs queued before it was added. */
type Payload = { storeId?: string; conversationId: string }

/**
 * Answers a WhatsApp conversation's pending messages (ADR 0030). Scheduled
 * a few seconds after each message; a burst is one turn: the turn waits
 * until the customer paused (`turnWait`), scheduling itself again until
 * then (a message deduplicated meanwhile rides on the job already waiting).
 * A turn already running makes it try again a bit later.
 */
@inject()
export default class RunAttendantTurn extends AppJob<Payload> {
  static options: JobOptions = {
    maxRetries: 3,
    retry: { backoff: exponentialBackoff({ baseDelay: '10s', maxDelay: '2m' }) },
  }

  constructor(
    private attendant: WhatsAppAttendantService,
    private conversations: WhatsAppConversationRepository
  ) {
    super()
  }

  static async afterMessage(
    storeId: string,
    conversationId: string,
    delaySeconds = TURN_TIMING.quiet
  ) {
    // Whole seconds, at least one (the queue refuses "0s").
    const delay = Math.max(1, Math.ceil(delaySeconds))
    await RunAttendantTurn.dispatch({ storeId, conversationId })
      .in(`${delay}s`)
      .dedup({ id: conversationId, ttl: `${Math.max(1, delay - 1)}s` })
  }

  async execute() {
    const { conversationId } = this.payload
    const storeId =
      this.payload.storeId ?? (await this.conversations.storeOfConversation(conversationId))
    if (!storeId) return
    const outcome = await this.attendant.runTurn(storeId, conversationId, { quiet: true })
    if (outcome === 'busy') await RunAttendantTurn.afterMessage(storeId, conversationId, 5)
    else if (outcome !== 'done') {
      await RunAttendantTurn.afterMessage(storeId, conversationId, outcome.wait)
    }
  }

  /** A customer left without an answer isn't worth an e-mail to the admins. */
  protected notifyFailureByEmail = false
}
