import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Infer } from '@vinejs/vine/types'
import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import DiscountType from '#enums/discount_type'
import PromotionKind from '#enums/promotion_kind'
import { broadcastMenuChanged } from '#helpers/realtime'
import {
  assertPromotionRule,
  discountStatus,
  isRunning,
  windowTurned,
  promotedPrice,
  promotionLabel,
  type PromotionRule,
} from '#discounts/promotions'
import Promotion from '#models/promotion'
import CategoryRepository from '#repositories/category_repository'
import ItemRepository from '#repositories/item_repository'
import PromotionRepository from '#repositories/promotion_repository'
import type { DiscountListOptions } from '#types/discount_query'
import type { promotionValidator } from '#validators/discount'

export type PromotionInput = Infer<typeof promotionValidator>

/**
 * A store's promotions (ADR 0029): managers set them, the menu and the
 * POS apply them by themselves (`runningInStore`, priced in
 * `#orders/pricing`). Every change broadcasts `menu.changed` after the
 * commit, so open menus show the new prices.
 */
@inject()
export default class PromotionService {
  constructor(
    private repo: PromotionRepository,
    private items: ItemRepository,
    private categories: CategoryRepository
  ) {}

  async list(storeId: string, options: DiscountListOptions, facets: boolean) {
    const page = await this.repo.paginateInStore(storeId, options)
    const counts = facets
      ? { status: await this.repo.statusCountsInStore(storeId, options) }
      : undefined
    const now = DateTime.now()
    return {
      data: page.all().map((promotion) => this.present(promotion, now)),
      meta: { ...page.getMeta(), facets: counts },
    }
  }

  async show(storeId: string, id: string) {
    return this.present(await this.repo.findByIdInStore(storeId, id), DateTime.now())
  }

  /** The promotions running now, as the pricing reads them. */
  async runningInStore(storeId: string, now: DateTime, trx?: TransactionClientContract) {
    const live = await this.repo.liveInStore(storeId, trx)
    return live.map((promotion) => promotion.toRule()).filter((rule) => isRunning(rule, now))
  }

  /**
   * The stores where a promotion started or stopped between `from` and `to`
   * (ADR 0029: prices change by the clock, with no write to announce them).
   */
  async storesWithTurnedWindows(from: DateTime, to: DateTime) {
    const live = await this.repo.liveAcrossStores()
    return [
      ...new Set(
        live
          .filter((promotion) => windowTurned(promotion.toRule(), from, to))
          .map((promotion) => promotion.storeId)
      ),
    ]
  }

  async create(storeId: string, input: PromotionInput) {
    const promotion = await db.transaction(async (trx) => {
      await this.assertTargets(storeId, input, trx)
      const created = await Promotion.create({ ...this.fields(input), storeId }, { client: trx })
      await this.syncTargets(created, input, trx)
      return created
    })
    broadcastMenuChanged(storeId)
    return await this.show(storeId, promotion.id)
  }

  async update(storeId: string, id: string, input: PromotionInput) {
    await db.transaction(async (trx) => {
      const promotion = await this.repo.findByIdInStore(storeId, id, trx)
      await this.assertTargets(storeId, input, trx)
      promotion.merge(this.fields(input))
      await promotion.useTransaction(trx).save()
      await this.syncTargets(promotion, input, trx)
    })
    broadcastMenuChanged(storeId)
    return await this.show(storeId, id)
  }

  /** Paused: off the menu until resumed. Repeating it changes nothing. */
  async setPaused(storeId: string, id: string, paused: boolean) {
    const promotion = await this.repo.findByIdInStore(storeId, id)
    if (Boolean(promotion.pausedAt) !== paused) {
      promotion.pausedAt = paused ? DateTime.now() : null
      await promotion.save()
      broadcastMenuChanged(storeId)
    }
    return this.present(promotion, DateTime.now())
  }

  /** Orders keep its name and the price before it on their lines. */
  async remove(storeId: string, id: string) {
    const promotion = await this.repo.findByIdInStore(storeId, id)
    await promotion.delete()
    broadcastMenuChanged(storeId)
  }

  private fields(input: PromotionInput) {
    // Every day is the same as no days set.
    const weekdays =
      input.weekdays && input.weekdays.length < 7 ? [...input.weekdays].sort((a, b) => a - b) : null
    const kind = input.kind ?? PromotionKind.PRICE
    const bundle = kind === PromotionKind.BUNDLE
    if (!bundle && (input.discountType === undefined || input.value === undefined)) {
      throw new AppException('Informe o desconto da promoção.', 422, 'E_INVALID_PROMOTION')
    }
    // A bundle has no price off: kept as 0% so the columns stay filled.
    const discountType = bundle ? DiscountType.PERCENT : input.discountType!
    const value = bundle ? 0 : input.value!
    const buyQuantity = bundle ? (input.buyQuantity ?? null) : null
    const payQuantity = bundle ? (input.payQuantity ?? null) : null
    assertPromotionRule({
      ...input,
      kind,
      discountType,
      value,
      buyQuantity,
      payQuantity,
      weekdays: input.weekdays?.length === 0 ? [] : weekdays,
    })
    return {
      name: input.name,
      kind,
      discountType,
      value,
      buyQuantity,
      payQuantity,
      weekdays,
      startTime: input.startTime ?? null,
      endTime: input.endTime ?? null,
      startsOn: input.startsOn ?? null,
      endsOn: input.endsOn ?? null,
    }
  }

  /** Items and categories of another store (or gone) are a 422, never linked. */
  private async assertTargets(
    storeId: string,
    input: PromotionInput,
    trx: TransactionClientContract
  ) {
    const [items, categories] = [
      await this.items.findManyInStore(storeId, input.itemIds, trx),
      await this.categories.findManyInStore(storeId, input.categoryIds, trx),
    ]
    if (items.length !== input.itemIds.length || categories.length !== input.categoryIds.length) {
      throw new AppException(
        'Alguns itens ou categorias não são desta loja.',
        422,
        'E_INVALID_PROMOTION_TARGET'
      )
    }
  }

  private async syncTargets(
    promotion: Promotion,
    input: PromotionInput,
    trx: TransactionClientContract
  ) {
    await promotion.related('items').sync(input.itemIds, true, trx)
    await promotion.related('categories').sync(input.categoryIds, true, trx)
  }

  /** As the panel lists it: the rule, its state now and what it does to each item it names. */
  private present(promotion: Promotion, now: DateTime) {
    const rule: PromotionRule = promotion.toRule()
    return {
      id: promotion.id,
      name: promotion.name,
      kind: promotion.kind,
      discountType: promotion.discountType,
      value: promotion.value,
      buyQuantity: promotion.buyQuantity,
      payQuantity: promotion.payQuantity,
      weekdays: promotion.weekdays,
      startTime: promotion.startTime,
      endTime: promotion.endTime,
      startsOn: promotion.startsOn,
      endsOn: promotion.endsOn,
      paused: Boolean(promotion.pausedAt),
      status: discountStatus(rule, now),
      /** Lowering prices right now (inside its days and hours). */
      running: isRunning(rule, now),
      label: promotionLabel(rule),
      items: promotion.items.map((item) => ({
        id: item.id,
        name: item.name,
        price: item.price,
        // A bundle doesn't change the price of one unit.
        promotedPrice:
          rule.kind === PromotionKind.BUNDLE ? item.price : promotedPrice(item.price, rule),
      })),
      categories: promotion.categories.map((category) => ({
        id: category.id,
        name: category.name,
      })),
      createdAt: promotion.createdAt.toISO()!,
      updatedAt: promotion.updatedAt.toISO()!,
    }
  }
}
