import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import { messageOnly, ok, updated } from '#helpers/api_response'
import AssistantAdminService from '#services/assistant_admin_service'
import {
  assistantFeedbackListValidator,
  assistantFeedbackReviewValidator,
  assistantPeriodValidator,
} from '#validators/assistant'
import { uuidValidator } from '#validators/common'
import { searchText, wantsFacets } from '#helpers/query_string_parser'

/** Super users: Pipo's ratings, their review and usage across stores (see the routes). */
@inject()
export default class AdminAssistantController {
  constructor(private admin: AssistantAdminService) {}

  async overview({ request }: HttpContext) {
    const { days } = await request.validateUsing(assistantPeriodValidator, { data: request.qs() })
    return ok(await this.admin.overview(days ?? 30))
  }

  async usage({ request }: HttpContext) {
    const { days } = await request.validateUsing(assistantPeriodValidator, { data: request.qs() })
    return ok(await this.admin.usageReport(days ?? 30))
  }

  async index({ request }: HttpContext) {
    const qs = request.qs()
    // Repeated keys are filters with several values; one value is a list too.
    const list = (value: unknown) => (value === undefined ? undefined : [value].flat())
    const filters = await assistantFeedbackListValidator.validate({
      ...qs,
      rating: list(qs.rating),
      status: list(qs.status),
      reasons: list(qs.reasons),
      model: list(qs.model),
      sort: [qs.sort].flat()[0],
      search: searchText(qs.search),
      facets: wantsFacets(qs),
    })
    const { data, meta } = await this.admin.list(filters)
    return ok(data, meta)
  }

  async show({ params }: HttpContext) {
    const id = await uuidValidator.validate(params.id)
    return ok(await this.admin.detail(id))
  }

  async update({ params, request, auth }: HttpContext) {
    const id = await uuidValidator.validate(params.id)
    const data = await request.validateUsing(assistantFeedbackReviewValidator)
    return updated(await this.admin.review(id, data, auth.getUserOrFail()), 'Avaliação revisada.')
  }

  async destroy({ params }: HttpContext) {
    const id = await uuidValidator.validate(params.id)
    await this.admin.remove(id)
    return messageOnly('Avaliação apagada.')
  }
}
