import { phoneVariants } from '#helpers/phone'
import Customer from '#models/customer'

/** A store's customers (by phone: both spellings of a Brazilian mobile match). */
export default class CustomerRepository {
  /** The store's customer rows of this phone, as a subquery of their ids. */
  idsByPhoneInStore(storeId: string, phone: string) {
    return Customer.query()
      .where('storeId', storeId)
      .whereIn('phone', phoneVariants(phone))
      .select('id')
  }

  /** The row the store last updated for this phone (the name it knows them by). */
  async latestByPhoneInStore(storeId: string, phone: string) {
    return await Customer.query()
      .where('storeId', storeId)
      .whereIn('phone', phoneVariants(phone))
      .orderBy('updatedAt', 'desc')
      .first()
  }
}
