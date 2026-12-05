import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import { messageOnly, ok, updated } from '#helpers/api_response'
import AssistantAdminService from '#services/assistant_admin_service'
import {
  assistantFeedbackFiltersValidator,
  assistantFeedbackReviewValidator,
  assistantPeriodValidator,
} from '#validators/assistant'
import { uuidValidator } from '#validators/common'
import {
  parsePagination,
  parseSort,
  pickQueryFilters,
  searchText,
  wantsFacets,
} from '#helpers/query_string_parser'

const FEEDBACK_FILTERS = ['rating', 'status', 'reasons', 'model', 'storeId'] as const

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
    const q = request.qs()
    // One value or several, each filter is a list.
    const lists = Object.entries(pickQueryFilters(q, FEEDBACK_FILTERS)).map(
      ([key, value]) => [key, [value].flat()] as const
    )
    const { storeId, ...filters } = await assistantFeedbackFiltersValidator.validate({
      ...Object.fromEntries(lists),
      search: searchText(q.search),
    })
    const { data, meta } = await this.admin.list({
      ...filters,
      storeId: storeId?.[0],
      ...parsePagination(q),
      sort: parseSort(q, { createdAt: 'created_at' }),
      facets: wantsFacets(q),
    })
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
