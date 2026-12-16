import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import type { JobOptions } from '@adonisjs/queue/types'
import AppJob from '#jobs/app_job'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import DailySummaryService from '#services/daily_summary_service'

/** Every hour (start/scheduler.ts): the daily summaries now due (`DailySummaryService`). */
@inject()
export default class SendDailySummaries extends AppJob<Record<string, never>> {
  static options: JobOptions = { maxRetries: 2 }

  constructor(private summaries: DailySummaryService) {
    super()
  }

  async execute() {
    await this.summaries.sendDue(DateTime.now().setZone(BUSINESS_TIMEZONE))
  }
}
