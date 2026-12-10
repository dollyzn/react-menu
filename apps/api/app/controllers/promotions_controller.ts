import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import { created, messageOnly, ok, updated } from '#helpers/api_response'
import {
  parsePagination,
  parseSort,
  pickQueryFilters,
  searchText,
  wantsFacets,
} from '#helpers/query_string_parser'
import PromotionService from '#services/promotion_service'
import { storeExistValidator, uuidValidator } from '#validators/common'
import { pausedValidator, promotionValidator } from '#validators/discount'

/** The managers' promotions (ADR 0029). */
@inject()
export default class PromotionsController {
  constructor(private promotions: PromotionService) {}

  async index({ params, request }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const q = request.qs()
    const { data, meta } = await this.promotions.list(
      storeId,
      {
        ...parsePagination(q),
        sort: parseSort(q, { name: 'name', createdAt: 'created_at', endsOn: 'ends_on' }),
        filters: { ...pickQueryFilters(q, ['status']), search: searchText(q.name) },
      },
      wantsFacets(q)
    )
    return ok(data, meta)
  }

  async show({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.promotionId)
    return ok(await this.promotions.show(storeId, id))
  }

  async store({ params, request }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const input = await request.validateUsing(promotionValidator)
    return created(await this.promotions.create(storeId, input), 'Promoção criada')
  }

  async update({ params, request }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.promotionId)
    const input = await request.validateUsing(promotionValidator)
    return updated(await this.promotions.update(storeId, id, input), 'Promoção atualizada')
  }

  async paused({ params, request }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.promotionId)
    const { paused } = await request.validateUsing(pausedValidator)
    return updated(
      await this.promotions.setPaused(storeId, id, paused),
      paused ? 'Promoção pausada' : 'Promoção retomada'
    )
  }

  async destroy({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.promotionId)
    await this.promotions.remove(storeId, id)
    return messageOnly('Promoção excluída')
  }
}
