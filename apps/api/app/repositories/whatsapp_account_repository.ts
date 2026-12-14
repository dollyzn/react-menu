import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { DateTime } from 'luxon'
import WhatsAppAccount, { type AppSync, type TemplateState } from '#models/whatsapp_account'

/**
 * The stores' WhatsApp numbers (`whatsapp_accounts`, one per store). Read
 * by the store, or by Meta's ids where Meta is the one asking (webhooks).
 */
export default class WhatsAppAccountRepository {
  async findInStore(storeId: string, trx?: TransactionClientContract) {
    return await WhatsAppAccount.query({ client: trx }).where('storeId', storeId).first()
  }

  /**
   * The store's account locked until the transaction ends: switches saved
   * by the panel and by Pipo read and write the latest row, one at a time.
   */
  async lockInStore(storeId: string, trx: TransactionClientContract) {
    return await WhatsAppAccount.query({ client: trx })
      .where('storeId', storeId)
      .forUpdate()
      .first()
  }

  /** The account a webhook is about (Meta names the number); null: another product's. */
  async findByPhoneNumberId(phoneNumberId: string) {
    return await WhatsAppAccount.findBy('phoneNumberId', phoneNumberId)
  }

  /** A job's account (its payload keeps the id only). */
  async find(id: string) {
    return await WhatsAppAccount.find(id)
  }

  /** Every connected number, with its store (`whatsapp:webhook`). */
  async allWithStore(storeId?: string) {
    const query = WhatsAppAccount.query().preload('store')
    if (storeId) query.where('storeId', storeId)
    return await query
  }

  /** The number is already another store's. */
  async numberTakenElsewhere(phoneNumberId: string, storeId: string) {
    const row = await WhatsAppAccount.query()
      .where('phoneNumberId', phoneNumberId)
      .whereNot('storeId', storeId)
      .first()
    return Boolean(row)
  }

  /**
   * The templates as the last poll read them, saved only while the account
   * is still the connection that poll was for (`webhook_subscribed_at`): a
   * reconnect meanwhile has its own, and the old WABA's never land on it.
   */
  async saveTemplatesIfSame(
    account: WhatsAppAccount,
    subscribedAt: DateTime | null,
    templates: Record<string, TemplateState>,
    checkedAt: DateTime
  ) {
    const query = WhatsAppAccount.query().where('id', account.id)
    if (subscribedAt) query.where('webhookSubscribedAt', subscribedAt.toJSDate())
    else query.whereNull('webhookSubscribedAt')
    const changed = await query.update({
      templates: JSON.stringify(templates),
      templatesCheckedAt: checkedAt.toJSDate(),
    })
    return Number(Array.isArray(changed) ? changed[0] : changed) > 0
  }

  /** The coexistence sync, saved only while the account is still that onboarding. */
  async saveAppSyncIfSame(accountId: string, onboardedAt: DateTime, sync: AppSync) {
    await WhatsAppAccount.query()
      .where('id', accountId)
      .where('appOnboardedAt', onboardedAt.toJSDate())
      .update({ appSync: JSON.stringify(sync) })
  }
}
