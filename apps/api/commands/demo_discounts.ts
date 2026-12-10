import { BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'
import app from '@adonisjs/core/services/app'
import { DateTime } from 'luxon'
import DiscountType from '#enums/discount_type'
import OrderChannel from '#enums/order_channel'
import PaymentMethod from '#enums/payment_method'
import StoreRole from '#enums/store_role'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import Category from '#models/category'
import Coupon from '#models/coupon'
import Item from '#models/item'
import Promotion from '#models/promotion'
import Store from '#models/store'
import OrderService from '#services/order_service'
import PromotionService from '#services/promotion_service'

/**
 * Example promotions, coupons and discounted counter orders (ADR 0029) on a
 * development store, to see the screens with data. Never in production;
 * safe to run again (found by name, code and Idempotency-Key):
 *
 *   node ace demo:discounts --store=jj-pasteis
 */
export default class DemoDiscounts extends BaseCommand {
  static commandName = 'demo:discounts'
  static description = 'Example promotions, coupons and discounted orders on a development store'
  static options: CommandOptions = { startApp: true }

  @flags.string({ description: 'Slug of the store', required: true })
  declare store: string

  async run() {
    if (app.inProduction) {
      this.logger.error('Só para desenvolvimento.')
      this.exitCode = 1
      return
    }
    const store = await Store.findBy('slug', this.store)
    if (!store) {
      this.logger.error(`Nenhuma loja com o slug "${this.store}".`)
      this.exitCode = 1
      return
    }
    await store.load('users')
    const manager = store.users.find((user) => user.$extras.pivot_role === StoreRole.MANAGER)
    if (!manager) {
      this.logger.error('A loja não tem gerente.')
      this.exitCode = 1
      return
    }

    const today = DateTime.now().setZone(BUSINESS_TIMEZONE)
    const iso = (date: DateTime) => date.toISODate()!
    const categories = await Category.query().where('storeId', store.id).preload('items')
    const category = (name: string) => categories.find((row) => row.name === name)
    const drinks = category('Bebidas')?.items ?? []
    const anyCategory = (names: string[]) =>
      names.map(category).filter((row): row is Category => Boolean(row))

    // Promotions: one running now, one in the afternoon on weekdays, one
    // only on weekends, one scheduled and one paused.
    const promotions = await this.app.container.make(PromotionService)
    const promotionRows = [
      {
        name: 'Bebida gelada com desconto',
        discountType: DiscountType.AMOUNT,
        value: 1,
        weekdays: null,
        startTime: null,
        endTime: null,
        startsOn: null,
        endsOn: iso(today.plus({ days: 20 })),
        itemIds: drinks.slice(0, 4).map((item) => item.id),
        categoryIds: [],
      },
      {
        name: 'Tarde do pastel',
        discountType: DiscountType.PERCENT,
        value: 15,
        weekdays: [1, 2, 3, 4, 5],
        startTime: '14:00',
        endTime: '17:00',
        startsOn: null,
        endsOn: null,
        itemIds: [],
        categoryIds: anyCategory(['Pastéis Simples', 'Pastéis Especiais']).map((row) => row.id),
      },
      {
        name: 'Doce de fim de semana',
        discountType: DiscountType.PERCENT,
        value: 10,
        weekdays: [0, 6],
        startTime: null,
        endTime: null,
        startsOn: null,
        endsOn: null,
        itemIds: [],
        categoryIds: anyCategory(['Pastéis Doces']).map((row) => row.id),
      },
      {
        name: 'Semana do hambúrguer',
        discountType: DiscountType.PERCENT,
        value: 20,
        weekdays: null,
        startTime: null,
        endTime: null,
        startsOn: iso(today.plus({ days: 7 })),
        endsOn: iso(today.plus({ days: 14 })),
        itemIds: [],
        categoryIds: anyCategory(['Hambúrguer padrão', 'Hambúrguer artesanal 150gr']).map(
          (row) => row.id
        ),
      },
      {
        name: 'Porção em dobro',
        discountType: DiscountType.AMOUNT,
        value: 5,
        weekdays: null,
        startTime: '18:00',
        endTime: '22:00',
        startsOn: null,
        endsOn: null,
        itemIds: [],
        categoryIds: anyCategory(['Porções de Mini Pastéis']).map((row) => row.id),
        paused: true,
      },
    ]
    for (const { paused, ...row } of promotionRows) {
      if (row.itemIds.length === 0 && row.categoryIds.length === 0) continue
      const existing = await Promotion.query().where({ storeId: store.id, name: row.name }).first()
      if (existing) continue
      const created = await promotions.create(store.id, row)
      if (paused) await promotions.setPaused(store.id, created.id, true)
      this.logger.info(`Promoção: ${row.name}`)
    }

    // Coupons: active, with rules, scheduled and paused.
    const couponRows = [
      {
        code: 'BEMVINDO10',
        description: 'Boas-vindas no Instagram',
        discountType: DiscountType.PERCENT,
        value: 10,
        maxDiscount: 8,
        firstOrderOnly: true,
        perCustomerLimit: 1,
      },
      {
        code: 'PASTEL5',
        description: 'Panfleto do bairro',
        discountType: DiscountType.AMOUNT,
        value: 5,
        minSubtotal: 40,
        usageLimit: 100,
      },
      {
        code: 'NATAL15',
        description: 'Semana do Natal',
        discountType: DiscountType.PERCENT,
        value: 15,
        startsOn: `${today.year}-12-20`,
        endsOn: `${today.year}-12-26`,
      },
      {
        code: 'VERAO',
        description: 'Campanha de verão (pausada)',
        discountType: DiscountType.PERCENT,
        value: 20,
        maxDiscount: 15,
        paused: true,
      },
    ]
    for (const { paused, ...row } of couponRows) {
      await Coupon.firstOrCreate(
        { storeId: store.id, code: row.code },
        {
          storeId: store.id,
          createdById: manager.id,
          firstOrderOnly: false,
          ...row,
          pausedAt: paused ? DateTime.now() : null,
        }
      )
    }
    this.logger.info(`Cupons: ${couponRows.map((row) => row.code).join(', ')}`)

    // Counter orders with each kind of discount (paid in cash), from items
    // without required choices.
    const simple = await Item.query()
      .whereIn(
        'categoryId',
        categories.map((row) => row.id)
      )
      .where('isAvailable', true)
      .whereDoesntHave('optionGroups', (groups) => groups.where('min_choices', '>', 0))
      .orderBy('price', 'desc')
      .limit(6)
    if (simple.length < 2) {
      this.logger.warning('Sem itens simples para os pedidos de exemplo.')
      return
    }
    const orders = await this.app.container.make(OrderService)
    const examples = [
      {
        key: 'coupon',
        customer: { name: 'Ana Souza', phone: '11987650001' },
        couponCode: 'PASTEL5',
        quantity: 4,
      },
      {
        key: 'manual',
        customer: { name: 'Carlos Lima' },
        discount: { type: DiscountType.PERCENT, value: 10, reason: 'Cliente fiel', manager: true },
        quantity: 2,
      },
      {
        key: 'both',
        customer: { name: 'Beatriz Rocha', phone: '11987650002' },
        couponCode: 'BEMVINDO10',
        discount: { type: DiscountType.AMOUNT, value: 3, reason: 'Demorou', manager: true },
        quantity: 3,
      },
    ]
    for (const [index, example] of examples.entries()) {
      try {
        const order = await orders.create(
          store.id,
          {
            channel: OrderChannel.POS,
            customer: example.customer,
            paymentMethod: PaymentMethod.COUNTER,
            counterMethod: 'cash',
            lines: [
              { itemId: simple[index % simple.length].id, quantity: example.quantity },
              { itemId: simple[(index + 1) % simple.length].id, quantity: 1 },
            ],
            couponCode: example.couponCode,
            discount: example.discount,
            idempotencyKey: `demo-discounts-${store.id}-${iso(today)}-${example.key}`,
          },
          manager
        )
        this.logger.info(
          `Pedido #${order.number} (${example.customer.name}): ${order.subtotal} → ${order.total}`
        )
      } catch (error) {
        this.logger.warning(`Pedido de ${example.customer.name} não criado: ${error.message}`)
      }
    }
    this.logger.success('Exemplos prontos.')
  }
}
