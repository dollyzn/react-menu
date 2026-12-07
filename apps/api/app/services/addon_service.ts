import { broadcastMenuChanged } from '#helpers/realtime'
import { inject } from '@adonisjs/core'
import type { MultipartFile } from '@adonisjs/core/bodyparser'
import db from '@adonisjs/lucid/services/db'
import type Addon from '#models/addon'
import { deleteEach } from '#helpers/bulk_delete'
import { deleteUpload } from '#helpers/uploads'
import { clearPhoto, replacePhoto } from '#helpers/photos'
import { applyBulkChanges, type BulkChange } from '#helpers/bulk_update'
import AddonRepository from '#repositories/addon_repository'
import ItemRepository from '#repositories/item_repository'
import type { AddonFindOptions, AddonListOptions } from '#types/addon_query'

/** Drive prefix of add-on photos uploaded in the panel (only those are ever deleted). */
const PHOTO_PREFIX = 'addons'

@inject()
export default class AddonService {
  constructor(
    private repo: AddonRepository,
    private items: ItemRepository
  ) {}

  async listInStore(storeId: string, options?: AddonListOptions) {
    return await this.repo.paginateInStore(storeId, options)
  }

  async getInStore(storeId: string, id: string, options?: AddonFindOptions) {
    return await this.repo.findByIdInStore(id, storeId, options)
  }

  /** The add-ons of one of the store's items (404 for another store's). */
  async getByItemInStore(storeId: string, itemId: string, options?: AddonFindOptions) {
    await this.items.findByIdInStore(itemId, storeId, { preload: false })
    return await this.repo.findByItemIdInStore(itemId, storeId, options)
  }

  async createForStore(storeId: string, data: Partial<Addon>) {
    // Not on any menu yet (an item or a group offers it): nothing to tell.
    return await db.transaction(async (trx) => this.repo.create({ ...data, storeId }, trx))
  }

  async updateInStore(storeId: string, id: string, data: Partial<Addon>) {
    const addon = await db.transaction(async (trx) => {
      const current = await this.repo.findByIdInStore(id, storeId, { preload: false }, trx)
      current.merge(data)
      await current.useTransaction(trx).save()
      return current
    })
    broadcastMenuChanged(storeId)
    return addon
  }

  async removeInStore(storeId: string, id: string) {
    const photoUrl = await db.transaction(async (trx) => {
      const addon = await this.repo.findByIdInStore(id, storeId, { preload: false }, trx)
      await addon.useTransaction(trx).delete()
      return addon.photoUrl
    })
    broadcastMenuChanged(storeId)
    await deleteUpload(photoUrl, PHOTO_PREFIX)
  }

  /**
   * Replaces the add-on's photo, like an item's: the new file is stored and
   * saved first and the old one deleted after (an orphan file at worst).
   */
  async setPhoto(storeId: string, id: string, photo: MultipartFile) {
    const addon = await this.repo.findByIdInStore(id, storeId, { preload: false })
    await replacePhoto(addon, PHOTO_PREFIX, photo)
    broadcastMenuChanged(storeId)
    return addon
  }

  /** Back to no photo. Repeating it is harmless. */
  async removePhoto(storeId: string, id: string) {
    const addon = await this.repo.findByIdInStore(id, storeId, { preload: false })
    await clearPhoto(addon, PHOTO_PREFIX)
    broadcastMenuChanged(storeId)
    return addon
  }

  /** Prices/availability of many add-ons at once, all or nothing (see applyBulkChanges). */
  async bulkUpdateForStore(storeId: string, changes: BulkChange[]) {
    const saved = await db.transaction(async (trx) => {
      const ids = changes.map((change) => change.id)
      const addons = await this.repo.lockManyInStore(storeId, ids, trx)
      return await applyBulkChanges(addons, changes, trx)
    })
    broadcastMenuChanged(storeId)
    return saved
  }

  async bulkDeleteForStore(storeId: string, ids: string[]) {
    const result = await deleteEach(await this.repo.findManyInStore(storeId, ids))
    if (result.deleted.length) broadcastMenuChanged(storeId)
    for (const addon of result.deleted) await deleteUpload(addon.photoUrl, PHOTO_PREFIX)
    return result
  }
}
