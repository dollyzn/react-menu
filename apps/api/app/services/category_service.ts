import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type Category from '#models/category'
import { deleteEach } from '#helpers/bulk_delete'
import { broadcastMenuChanged } from '#helpers/realtime'
import CategoryRepository from '#repositories/category_repository'
import type { CategoryFindOptions, CategoryListOptions } from '#types/category_query'

/**
 * A store's categories. Every change broadcasts `menu.changed` after the
 * commit: open menus and the POS show the categories as sections.
 */
@inject()
export default class CategoryService {
  constructor(private repo: CategoryRepository) {}

  async listInStore(storeId: string, options?: CategoryListOptions) {
    return await this.repo.paginateInStore(storeId, options)
  }

  async getInStore(storeId: string, id: number, options?: CategoryFindOptions) {
    return await this.repo.findByIdInStore(id, storeId, options)
  }

  async createInStore(storeId: string, data: Partial<Category>) {
    const category = await db.transaction(async (trx) => {
      const order = await this.repo.nextOrderInStore(storeId, trx)
      // Explicit, so the answer carries it (the column default isn't read back).
      return await this.repo.create(
        { ...data, storeId, requiresPreparation: data.requiresPreparation ?? true, order },
        trx
      )
    })
    broadcastMenuChanged(storeId)
    return category
  }

  async updateInStore(storeId: string, id: number, data: Partial<Category>) {
    const category = await db.transaction(async (trx) => {
      const current = await this.repo.findByIdInStore(id, storeId, { preload: false }, trx)
      current.merge(data)
      await current.useTransaction(trx).save()
      return current
    })
    broadcastMenuChanged(storeId)
    return category
  }

  async removeInStore(storeId: string, id: number) {
    await db.transaction(async (trx) => {
      const category = await this.repo.findByIdInStore(id, storeId, { preload: false }, trx)
      await category.useTransaction(trx).delete()
    })
    broadcastMenuChanged(storeId)
  }

  async reorderInStore(storeId: string, ids: number[]) {
    await db.transaction(async (trx) => this.repo.reorderInStore(storeId, ids, trx))
    broadcastMenuChanged(storeId)
  }

  async bulkDeleteForStore(storeId: string, ids: number[]) {
    const result = await deleteEach(await this.repo.findManyInStore(storeId, ids))
    if (result.deleted.length) broadcastMenuChanged(storeId)
    return result
  }
}
