import { inject } from '@adonisjs/core'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import db from '@adonisjs/lucid/services/db'
import type { Infer } from '@vinejs/vine/types'
import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import { money } from '#helpers/money'
import {
  assertCouponRule,
  assertCouponUsable,
  couponDiscount,
  couponBase,
  needsPhone,
  normalizeCode,
} from '#discounts/coupons'
import { discountStatus } from '#discounts/promotions'
import Coupon from '#models/coupon'
import type User from '#models/user'
import CategoryRepository from '#repositories/category_repository'
import CouponRepository from '#repositories/coupon_repository'
import ItemRepository from '#repositories/item_repository'
import type { DiscountListOptions } from '#types/discount_query'
import type { couponValidator } from '#validators/discount'

export type CouponInput = Infer<typeof couponValidator>

const CODE_TAKEN = () =>
  new AppException('Já existe um cupom com este código.', 422, 'E_COUPON_CODE_TAKEN')

/** Two saves of the same code at once: the unique index refuses the second, said as a taken code. */
async function codeTakenOnRace<T>(write: Promise<T>) {
  try {
    return await write
  } catch (error) {
    if ((error as { code?: string }).code === '23505') throw CODE_TAKEN()
    throw error
  }
}

/**
 * A store's coupons (ADR 0029): managers create them, customers and
 * cashiers type them (`redeem`, inside the order's transaction, which
 * already holds the store's row: uses are counted with no race).
 */
@inject()
export default class CouponService {
  constructor(
    private repo: CouponRepository,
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
      data: page.all().map((coupon) =>
        this.present(coupon, now, {
          uses: Number(coupon.$extras.uses ?? 0),
          discountTotal: money(Number(coupon.$extras.discount_total ?? 0)),
        })
      ),
      meta: { ...page.getMeta(), facets: counts },
    }
  }

  async create(storeId: string, input: CouponInput, actor: User) {
    const fields = this.fields(input)
    await this.assertFreeCode(storeId, fields.code)
    const id = await codeTakenOnRace(
      db.transaction(async (trx) => {
        await this.assertTargets(storeId, input, trx)
        const coupon = await Coupon.create(
          { ...fields, storeId, createdById: actor.id },
          { client: trx }
        )
        await this.syncTargets(coupon, input, trx)
        return coupon.id
      })
    )
    return await this.withUsage(await this.repo.findByIdInStore(storeId, id))
  }

  /** Orders keep the code they used; a new code only applies from now on. */
  async update(storeId: string, id: string, input: CouponInput) {
    const fields = this.fields(input)
    await this.assertFreeCode(storeId, fields.code, id)
    await codeTakenOnRace(
      db.transaction(async (trx) => {
        const coupon = await this.repo.findByIdInStore(storeId, id, trx)
        await this.assertTargets(storeId, input, trx)
        coupon.merge(fields)
        await coupon.useTransaction(trx).save()
        await this.syncTargets(coupon, input, trx)
      })
    )
    return await this.withUsage(await this.repo.findByIdInStore(storeId, id))
  }

  async setPaused(storeId: string, id: string, paused: boolean) {
    const coupon = await this.repo.findByIdInStore(storeId, id)
    if (Boolean(coupon.pausedAt) !== paused) {
      coupon.pausedAt = paused ? DateTime.now() : null
      await coupon.save()
    }
    return await this.withUsage(coupon)
  }

  /** Only a coupon never used: one with orders is paused instead (reports read it by code). */
  async remove(storeId: string, id: string) {
    const coupon = await this.repo.findByIdInStore(storeId, id)
    const { uses } = await this.repo.usageOf(coupon.id)
    if (uses > 0) {
      throw new AppException(
        'Este cupom já foi usado em pedidos. Pause-o para que não seja mais aceito.',
        409,
        'E_COUPON_USED_IN_ORDERS'
      )
    }
    await coupon.delete()
  }

  /**
   * The coupon a customer or cashier typed, checked against this order:
   * the discount it gives, or the 422 that says why not. Run inside the
   * order's transaction (the store row is locked: uses can't race).
   * `checkCustomer: false` (the public quote) leaves out the rules that
   * depend on the phone's past orders: anyone may type any phone there, and
   * the answer would tell whether that number has ordered at the store.
   * The order itself still checks them. A coupon for some items counts
   * only their lines (`lines`, after their promotions and discounts).
   */
  async redeem(
    storeId: string,
    typed: string,
    order: {
      subtotal: number
      lines: { item: { id: string; categoryId: number }; total: number }[]
      phone: string | null
      now: DateTime
      checkCustomer?: boolean
    },
    trx?: TransactionClientContract
  ) {
    const coupon = await this.repo.findByCodeInStore(storeId, normalizeCode(typed), trx)
    if (!coupon) throw new AppException('Cupom não encontrado.', 422, 'E_COUPON_INVALID')
    const customer =
      order.phone && needsPhone(coupon) && order.checkCustomer !== false
        ? await this.repo.customerUsageInStore(storeId, coupon.id, order.phone, trx)
        : { customerOrders: 0, customerUses: 0 }
    const usage = coupon.usageLimit === null ? null : await this.repo.usageOf(coupon.id, trx)
    const rule = coupon.toRule()
    const base = couponBase(rule, order.lines)
    assertCouponUsable(rule, {
      now: order.now,
      subtotal: order.subtotal,
      ...base,
      uses: usage?.uses ?? 0,
      phone: order.phone,
      ...customer,
    })
    return { coupon, discount: couponDiscount(rule, base.eligible) }
  }

  private fields(input: CouponInput) {
    const fields = {
      code: normalizeCode(input.code),
      description: input.description || null,
      discountType: input.discountType,
      value: input.value,
      maxDiscount: input.maxDiscount ?? null,
      minSubtotal: input.minSubtotal ?? null,
      startsOn: input.startsOn ?? null,
      endsOn: input.endsOn ?? null,
      usageLimit: input.usageLimit ?? null,
      perCustomerLimit: input.perCustomerLimit ?? null,
      firstOrderOnly: input.firstOrderOnly,
      scoped: Boolean(input.itemIds?.length || input.categoryIds?.length),
    }
    assertCouponRule(fields)
    return fields
  }

  /** Items and categories of another store (or gone) are a 422, never linked. */
  private async assertTargets(storeId: string, input: CouponInput, trx: TransactionClientContract) {
    const itemIds = input.itemIds ?? []
    const categoryIds = input.categoryIds ?? []
    const [items, categories] = [
      await this.items.findManyInStore(storeId, itemIds, trx),
      await this.categories.findManyInStore(storeId, categoryIds, trx),
    ]
    if (items.length !== itemIds.length || categories.length !== categoryIds.length) {
      throw new AppException(
        'Alguns itens ou categorias não são desta loja.',
        422,
        'E_INVALID_COUPON_TARGET'
      )
    }
  }

  private async syncTargets(coupon: Coupon, input: CouponInput, trx: TransactionClientContract) {
    await coupon.related('items').sync(input.itemIds ?? [], true, trx)
    await coupon.related('categories').sync(input.categoryIds ?? [], true, trx)
  }

  private async assertFreeCode(storeId: string, code: string, exceptId?: string) {
    if (await this.repo.codeTakenInStore(storeId, code, exceptId)) {
      throw CODE_TAKEN()
    }
  }

  private async withUsage(coupon: Coupon) {
    return this.present(coupon, DateTime.now(), await this.repo.usageOf(coupon.id))
  }

  private present(coupon: Coupon, now: DateTime, usage: { uses: number; discountTotal: number }) {
    return {
      id: coupon.id,
      code: coupon.code,
      description: coupon.description,
      discountType: coupon.discountType,
      value: coupon.value,
      maxDiscount: coupon.maxDiscount,
      minSubtotal: coupon.minSubtotal,
      startsOn: coupon.startsOn,
      endsOn: coupon.endsOn,
      usageLimit: coupon.usageLimit,
      perCustomerLimit: coupon.perCustomerLimit,
      firstOrderOnly: coupon.firstOrderOnly,
      /** Only these when `scoped` (none left: it covers nothing). */
      scoped: coupon.scoped,
      items: coupon.items.map((item) => ({ id: item.id, name: item.name })),
      categories: coupon.categories.map((category) => ({ id: category.id, name: category.name })),
      paused: Boolean(coupon.pausedAt),
      status: discountStatus(coupon, now),
      /** Orders not cancelled that used it. */
      uses: usage.uses,
      /** What it took off those orders. */
      discountTotal: usage.discountTotal,
      createdAt: coupon.createdAt.toISO()!,
      updatedAt: coupon.updatedAt.toISO()!,
    }
  }
}
