import { broadcastMenuChanged } from '#helpers/realtime'
import { inject } from '@adonisjs/core'
import type { MultipartFile } from '@adonisjs/core/bodyparser'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type Item from '#models/item'
import AppException from '#exceptions/app_exception'
import { deleteEach } from '#helpers/bulk_delete'
import { deleteUpload } from '#helpers/uploads'
import { applyBulkChanges, type BulkChange } from '#helpers/bulk_update'
import OptionGroupService from '#services/option_group_service'
import ItemRepository from '#repositories/item_repository'
import AddonRepository from '#repositories/addon_repository'
import CategoryRepository from '#repositories/category_repository'
import type { ItemFindOptions, ItemListOptions } from '#types/item_query'
import { clearPhoto, replacePhoto } from '#helpers/photos'

/** Item photos live under this drive prefix (only these are ever deleted). */
const PHOTO_PREFIX = 'items'

@inject()
export default class ItemService {
  constructor(
    private repo: ItemRepository,
    private addonRepo: AddonRepository,
    private categoryRepo: CategoryRepository,
    private optionGroups: OptionGroupService
  ) {}

  async getInStore(storeId: string, id: string, options?: ItemFindOptions) {
    return await this.repo.findByIdInStore(id, storeId, options)
  }

  async listInStore(storeId: string, options?: ItemListOptions) {
    return await this.repo.paginateInStore(storeId, options)
  }

  /** Counts per filter option (keyed like the table's filters). */
  async facetsInStore(storeId: string, options?: ItemListOptions) {
    // Keyed by the list's filter name (`category_name`), as the query string sends it.
    return { category_name: await this.repo.categoryFacetInStore(storeId, options?.filters) }
  }

  async getByCategoryInStore(storeId: string, categoryId: number, options?: ItemFindOptions) {
    await this.categoryRepo.findByIdInStore(categoryId, storeId, { preload: false })
    return await this.repo.findByCategoryInStore(storeId, categoryId, options)
  }

  async create(
    storeId: string,
    data: Partial<Item> & { addonIds?: string[]; optionGroupIds?: string[] }
  ) {
    const item = await db.transaction(async (trx) => {
      const { addonIds, optionGroupIds, ...itemData } = data
      await this.categoryRepo.findByIdInStore(
        itemData.categoryId!,
        storeId,
        { preload: false },
        trx
      )

      const order = await this.repo.nextOrderInCategory(itemData.categoryId!, trx)
      const created = await this.repo.create({ ...itemData, order }, trx)

      if (addonIds?.length) await this.syncAddons(created, storeId, addonIds, trx)
      if (optionGroupIds !== undefined)
        await this.syncOptionGroups(created, storeId, optionGroupIds, trx)
      return await this.withRelations(created)
    })
    // A new item shows on open menus and the POS.
    broadcastMenuChanged(storeId)
    return item
  }

  /** `outer`: the caller's transaction; the caller broadcasts after its commit. */
  async update(
    storeId: string,
    id: string,
    data: Partial<Item> & { addonIds?: string[]; optionGroupIds?: string[] },
    outer?: TransactionClientContract
  ) {
    const run = async (trx: TransactionClientContract) => {
      // Locked: its groups and add-ons live in other tables, so an edit of
      // only those would never wait for another one.
      const current = await this.repo.lockByIdInStore(id, storeId, trx)
      const { addonIds, optionGroupIds, ...itemData } = data
      if (itemData.categoryId !== undefined && itemData.categoryId !== current.categoryId) {
        await this.categoryRepo.findByIdInStore(
          itemData.categoryId,
          storeId,
          { preload: false },
          trx
        )
        // Moving to another category appends the item to its end.
        itemData.order = await this.repo.nextOrderInCategory(itemData.categoryId, trx)
      }

      current.merge(itemData)
      await current.useTransaction(trx).save()

      if (addonIds !== undefined) await this.syncAddons(current, storeId, addonIds, trx)
      if (optionGroupIds !== undefined)
        await this.syncOptionGroups(current, storeId, optionGroupIds, trx)
      return await this.withRelations(current)
    }
    if (outer) return await run(outer)
    const updated = await db.transaction(run)
    broadcastMenuChanged(storeId)
    return updated
  }

  async reorderInCategory(storeId: string, categoryId: number, ids: string[]) {
    await db.transaction(async (trx) => {
      await this.categoryRepo.findByIdInStore(categoryId, storeId, { preload: false }, trx)
      await this.repo.reorderInCategory(categoryId, ids, trx)
    })
    broadcastMenuChanged(storeId)
  }

  async removeInStore(storeId: string, id: string) {
    const photoUrl = await db.transaction(async (trx) => {
      const item = await this.repo.findByIdInStore(id, storeId, { preload: false }, trx)
      await item.useTransaction(trx).delete()
      return item.photoUrl
    })
    broadcastMenuChanged(storeId)
    await deleteUpload(photoUrl, PHOTO_PREFIX)
  }

  /**
   * Replaces the item's photo. The new file is stored and saved first; the
   * old one is deleted after, so a failure leaves an orphan file at worst,
   * never an item pointing at a missing photo.
   */
  async setPhoto(storeId: string, id: string, photo: MultipartFile) {
    const item = await this.repo.findByIdInStore(id, storeId, { preload: false })
    await replacePhoto(item, PHOTO_PREFIX, photo)
    broadcastMenuChanged(storeId)
    return await this.withRelations(item)
  }

  /** Back to no photo (the menu shows a placeholder). Repeating it is harmless. */
  async removePhoto(storeId: string, id: string) {
    const item = await this.repo.findByIdInStore(id, storeId, { preload: false })
    await clearPhoto(item, PHOTO_PREFIX)
    broadcastMenuChanged(storeId)
    return await this.withRelations(item)
  }

  private async withRelations(item: Item) {
    await item.load('category')
    await item.load('addons')
    await item.load('optionGroups', (groups) => groups.orderBy('item_option_groups.order', 'asc'))
    return item
  }

  /** Prices/availability of many items at once, all or nothing (see applyBulkChanges). */
  async bulkUpdateForStore(storeId: string, changes: BulkChange[]) {
    // Add-ons may be free; an item always costs something (as in its own form).
    if (changes.some((change) => change.price !== undefined && change.price <= 0)) {
      throw new AppException('O preço de um item deve ser maior que zero.', 422, 'E_INVALID_PRICE')
    }
    const saved = await db.transaction(async (trx) => {
      const ids = changes.map((change) => change.id)
      const items = await this.repo.lockManyInStore(storeId, ids, trx)
      return await applyBulkChanges(items, changes, trx)
    })
    broadcastMenuChanged(storeId)
    return saved
  }

  async bulkDeleteForStore(storeId: string, ids: string[]) {
    const items = await this.repo.findManyInStore(storeId, ids)
    const result = await deleteEach(items)
    if (result.deleted.length) broadcastMenuChanged(storeId)
    for (const item of result.deleted) await deleteUpload(item.photoUrl, PHOTO_PREFIX)
    return result
  }

  /** Attaches choice groups of this store to the item, in the given order. */
  private async syncOptionGroups(
    item: Item,
    storeId: string,
    ids: string[],
    trx: TransactionClientContract
  ) {
    const valid = await this.optionGroups.validIds(storeId, ids, trx)
    await item
      .useTransaction(trx)
      .related('optionGroups')
      .sync(Object.fromEntries(valid.map((groupId, order) => [groupId, { order }])))
  }

  /** The item's free add-ons: only the store's (422 `E_INVALID_ADDON` otherwise). */
  private async syncAddons(
    item: Item,
    storeId: string,
    ids: string[],
    trx: TransactionClientContract
  ) {
    const valid = await this.addonRepo.idsInStore(storeId, ids, trx)
    if (valid.length !== new Set(ids).size) {
      throw new AppException(
        'Um dos adicionais não existe nesta loja (pode ter sido excluído).',
        422,
        'E_INVALID_ADDON'
      )
    }
    await item.useTransaction(trx).related('addons').sync(valid)
  }
}
