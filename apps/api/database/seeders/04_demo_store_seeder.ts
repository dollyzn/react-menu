import { BaseSeeder } from '@adonisjs/lucid/seeders'
import { DateTime } from 'luxon'
import env from '#start/env'
import StoreStatus from '#enums/store_status'
import KitchenEvent from '#models/kitchen_event'
import Store from '#models/store'
import User from '#models/user'
import AppException from '#exceptions/app_exception'
import CatalogImportService from '#services/catalog_import_service'
import { JJ_PASTEIS, JJ_PASTEIS_PROFILE } from '#catalog/jj_pasteis'
import { MIN_SAMPLES, PACE_DAYS } from '#kitchen/wait_estimate'

/**
 * Demo data for local development and tests: JJ Pastéis as the default
 * store, linked to the bootstrap admin, with its real catalog (menu, groups,
 * stock and profile: app/catalog/jj_pasteis.ts, the same `node ace jj:setup`
 * loads in production), and a busy hour of kitchen taps yesterday so the
 * menu's wait is live (ADR 0026). Never runs in production. Safe to run
 * again: the store and its catalog are created once, profile fields only
 * where empty, taps only when the last week has none.
 */
export default class DemoStoreSeeder extends BaseSeeder {
  static environment = ['development', 'test']

  async run() {
    const store = (await Store.findBy('slug', 'jj-pasteis')) ?? (await this.createStore())
    const importer = new CatalogImportService()
    // Description, address, Instagram, logo and banner (only where empty).
    await importer.applyProfile(store, JJ_PASTEIS_PROFILE)
    try {
      await importer.import(store, JJ_PASTEIS, { note: 'Estoque inicial (demo)' })
    } catch (error) {
      // Already loaded (or edited in the panel): keep it.
      if (!(error instanceof AppException && error.code === 'E_STORE_NOT_EMPTY')) throw error
    }
    await this.kitchenPace(store)
  }

  /** Yesterday's rush: a pastry every 90 seconds, enough for a pace. */
  private async kitchenPace(store: Store) {
    const since = DateTime.now().minus({ days: PACE_DAYS - 1 })
    const recent = await KitchenEvent.query()
      .where('storeId', store.id)
      .where('createdAt', '>=', since.toSQL()!)
      .first()
    if (recent) return
    const start = DateTime.now().minus({ days: 1 }).set({ hour: 19, minute: 0, second: 0 })
    await KitchenEvent.createMany(
      Array.from({ length: MIN_SAMPLES * 3 }, (_, index) => ({
        storeId: store.id,
        units: 1,
        createdAt: start.plus({ seconds: index * 90 }),
      }))
    )
  }

  private async createStore(): Promise<Store> {
    const admin = await User.findByEmail(env.get('ADMIN_USER'))
    if (!admin) throw new Error('Seed the admin first (03_user_seeder).')
    const store = await Store.create({
      name: 'JJ Pastéis',
      slug: 'jj-pasteis',
      status: StoreStatus.OPEN,
      // A demo number (the real one is set in the panel).
      phone: '5511912345678',
      pickupEtaMinutes: 15,
      isDefault: true,
    })
    await store.related('users').attach([admin.id])
    return store
  }
}
