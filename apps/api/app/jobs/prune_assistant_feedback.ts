import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import type { JobOptions } from '@adonisjs/queue/types'
import AppJob from '#jobs/app_job'
import AssistantFeedbackRepository from '#repositories/assistant_feedback_repository'
import { FEEDBACK_RETENTION_DAYS, snapshotCutoff } from '#assistant/feedback'

/**
 * Every night (scheduled in start/scheduler.ts): the question and the answer
 * kept with a rating go after 180 days; the rating and its numbers stay.
 */
export default class PruneAssistantFeedback extends AppJob<Record<string, never>> {
  static options: JobOptions = { maxRetries: 2 }

  async execute() {
    await pruneAssistantFeedback(DateTime.now())
  }
}

/** The work, for a given moment (tests pass their own). */
export async function pruneAssistantFeedback(now: DateTime) {
  const repo = await app.container.make(AssistantFeedbackRepository)
  const pruned = await repo.pruneSnapshots(snapshotCutoff(now))
  if (pruned > 0) {
    logger.info({ pruned, days: FEEDBACK_RETENTION_DAYS }, 'assistant feedback snapshots dropped')
  }
  return pruned
}
