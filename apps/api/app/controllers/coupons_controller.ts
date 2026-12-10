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
import CouponService from '#services/coupon_service'
import { storeExistValidator, uuidValidator } from '#validators/common'
import { couponValidator, pausedValidator } from '#validators/discount'

/** The managers' coupons (ADR 0029). */
@inject()
export default class CouponsController {
  constructor(private coupons: CouponService) {}

  async index({ params, request }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const q = request.qs()
    const { data, meta } = await this.coupons.list(
      storeId,
      {
        ...parsePagination(q),
        sort: parseSort(q, {
          code: 'code',
          createdAt: 'created_at',
          endsOn: 'ends_on',
          uses: 'uses',
          discountTotal: 'discount_total',
        }),
        filters: { ...pickQueryFilters(q, ['status']), search: searchText(q.code) },
      },
      wantsFacets(q)
    )
    return ok(data, meta)
  }

  async store({ params, request, auth }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const input = await request.validateUsing(couponValidator)
    return created(await this.coupons.create(storeId, input, auth.getUserOrFail()), 'Cupom criado')
  }

  async update({ params, request }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.couponId)
    const input = await request.validateUsing(couponValidator)
    return updated(await this.coupons.update(storeId, id, input), 'Cupom atualizado')
  }

  async paused({ params, request }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.couponId)
    const { paused } = await request.validateUsing(pausedValidator)
    return updated(
      await this.coupons.setPaused(storeId, id, paused),
      paused ? 'Cupom pausado' : 'Cupom reativado'
    )
  }

  async destroy({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.couponId)
    await this.coupons.remove(storeId, id)
    return messageOnly('Cupom excluído')
  }
}
