import { inject } from '@adonisjs/core'
import { exponentialBackoff } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'
import AppJob from '#jobs/app_job'
import WhatsAppAttendantService, { TURN_DELAY_SECONDS } from '#services/whatsapp_attendant_service'

type Payload = { conversationId: string }

/**
 * Answers a WhatsApp conversation's pending messages (ADR 0030). Scheduled
 * a few seconds after each message, so a burst is one turn (messages that
 * arrive within the dedup window ride on the job already waiting); a turn
 * already running makes it try again a bit later.
 */
@inject()
export default class RunAttendantTurn extends AppJob<Payload> {
  static options: JobOptions = {
    maxRetries: 3,
    retry: { backoff: exponentialBackoff({ baseDelay: '10s', maxDelay: '2m' }) },
  }

  constructor(private attendant: WhatsAppAttendantService) {
    super()
  }

  static async afterMessage(conversationId: string, delaySeconds = TURN_DELAY_SECONDS) {
    await RunAttendantTurn.dispatch({ conversationId })
      .in(`${delaySeconds}s`)
      .dedup({ id: conversationId, ttl: `${Math.max(1, delaySeconds - 1)}s` })
  }

  async execute() {
    const outcome = await this.attendant.runTurn(this.payload.conversationId)
    if (outcome === 'busy') await RunAttendantTurn.afterMessage(this.payload.conversationId, 5)
  }

  /** A customer left without an answer isn't worth an e-mail to the admins. */
  protected notifyFailureByEmail = false
}
