import { inject } from '@adonisjs/core'
import Bowser from 'bowser'
import { DateTime } from 'luxon'
import type Store from '#models/store'
import type Item from '#models/item'
import InventoryService from '#services/inventory_service'
import PaymentService from '#services/payment_service'
import PaymentMethod from '#enums/payment_method'
import { cardFeePercents } from '#payments/card_fee'
import WhatsAppAccountService from '#services/whatsapp_account_service'
import OrderRepository from '#repositories/order_repository'
import StoreRepository from '#repositories/store_repository'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { openingMenuAt, popularToday } from '#menu/badges'
import { presentCategories } from '#menu/present'
import WaitTimeService from '#services/wait_time_service'
import PromotionService from '#services/promotion_service'
import type { WaitEstimate } from '#kitchen/wait_estimate'

/** Public store fields; never includes credentials or internal settings. */
export function publicStore(
  store: Store,
  paymentMethods: PaymentMethod[],
  whatsapp: PublicWhatsApp = { notifications: false, login: null },
  wait: WaitEstimate = { minutes: store.pickupEtaMinutes, live: false }
) {
  return {
    id: store.id,
    name: store.name,
    slug: store.slug,
    status: store.status,
    isOpen: store.isOpen,
    /** When an open store closes / a closed one opens (on a schedule), ISO or null. */
    closesAt: store.closesAt,
    opensAt: store.opensAt,
    openingHours: store.scheduleEnabled ? store.openingHours : null,
    description: store.description,
    address: store.address,
    phone: store.phone,
    instagramUrl: store.instagramUrl,
    ifoodUrl: store.ifoodUrl,
    bannerUrl: store.bannerUrl,
    bannerBlur: store.bannerBlur,
    photoUrl: store.photoUrl,
    photoBlur: store.photoBlur,
    pickupEtaMinutes: store.pickupEtaMinutes,
    /** How long a new order takes now: the kitchen's queue and pace, plus frying (`live`), else the fixed estimate. */
    wait,
    /** Served at "/" (its /<slug> page points there as canonical). */
    isDefault: store.isDefault,
    updatedAt: store.updatedAt.toISO()!,
    /** Checkout options, in display order (online first). */
    paymentMethods,
    /** Card fee the customer pays on top online (percent per type); null: none. */
    cardFees: paymentMethods.includes(PaymentMethod.CARD) ? cardFeePercents(store) : null,
    /** WhatsApp (ADR 0025): notices at checkout, history sign-in ways (null: none). */
    whatsapp,
  }
}

type PublicWhatsApp = ReturnType<WhatsAppAccountService['publicFeatures']>

@inject()
export default class PublicMenuService {
  constructor(
    private inventory: InventoryService,
    private payments: PaymentService,
    private whatsapp: WhatsAppAccountService,
    private orders: OrderRepository,
    private stores: StoreRepository,
    private waits: WaitTimeService,
    private promotions: PromotionService
  ) {}

  /** Menus a search engine may list (sitemap): every store not under maintenance. */
  async listStores() {
    const stores = await this.stores.listPublic()
    return stores.map((store) => ({
      slug: store.slug,
      isDefault: store.isDefault,
      updatedAt: store.updatedAt.toISO()!,
    }))
  }

  /** The menu of a store by slug, or of the default store when slug is omitted. */
  async menu(slug: string | undefined, userAgent: string | undefined, options = { track: true }) {
    const store = await this.stores.findWithMenu({ slug: slug ?? null })
    if (options.track) await this.trackView(store, userAgent)
    // The live wait, also on refreshes not counted as visits (`preview`):
    // the menu re-reads itself every couple of minutes. A partner's POS
    // (`menuOf`) has no use for it.
    return await this.present(store, undefined, { wait: true, promotions: true })
  }

  /**
   * A store's menu by id, with only the items `include` keeps (a partner's
   * POS, ADR 0024: what the partner may sell). Not counted as a visit.
   * No promotions: a partner sells at the menu's prices (ADR 0029).
   */
  async menuOf(storeId: string, include: (item: Item) => boolean) {
    return await this.present(await this.stores.findWithMenu({ id: storeId }), include)
  }

  private async present(
    store: Store,
    include?: (item: Item) => boolean,
    options = { wait: false, promotions: false }
  ) {
    const now = DateTime.now()
    const today = now.setZone(BUSINESS_TIMEZONE).toISODate()!
    const categories = presentCategories(store.categories, {
      left: await this.inventory.capacities(store),
      popular: popularToday(await this.orders.unitsSoldInStore(store.id, today)),
      openedAt: openingMenuAt(
        store.categories.flatMap((category) => category.items).map((item) => item.createdAt)
      ),
      now,
      include,
      promotions: options.promotions ? await this.promotions.runningInStore(store.id, now) : [],
    })
    return {
      store: publicStore(
        store,
        this.payments.checkoutMethods(store),
        this.whatsapp.publicFeatures(await this.whatsapp.forStore(store.id)),
        options.wait ? await this.waits.forNewOrder(store) : undefined
      ),
      categories,
    }
  }

  /** The menu's "Pronto em ~N min agora", refreshed while it stays open; with `lines`, for that bag. */
  async wait(slug: string, lines: { itemId: string; quantity: number }[] = []) {
    return await this.waits.forNewOrder(await this.findBySlug(slug), lines)
  }

  async findBySlug(slug: string) {
    return await this.stores.findBySlug(slug)
  }

  private async trackView(store: Store, userAgent: string | undefined) {
    const platform = userAgent ? Bowser.parse(userAgent).platform.type : undefined
    await store.incrementViews(platform === 'mobile' ? 'mobile' : 'desktop')
  }
}
