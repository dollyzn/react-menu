import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import { ok } from '#helpers/api_response'
import ReportService from '#services/report_service'
import { storeExistValidator } from '#validators/common'
import { reportPeriodValidator } from '#validators/report'

/** Sales reports (managers only, see routes); a year at most (422 `E_PERIOD_TOO_LONG`). */
@inject()
export default class ReportsController {
  constructor(private reports: ReportService) {}

  async sales({ params, request }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const { from, to } = await request.validateUsing(reportPeriodValidator, { data: request.qs() })
    const range = {
      from: DateTime.fromJSDate(from).toISODate()!,
      to: DateTime.fromJSDate(to).toISODate()!,
    }
    return ok(await this.reports.sales(storeId, range))
  }
}
