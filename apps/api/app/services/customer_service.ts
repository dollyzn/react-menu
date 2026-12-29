import db from '@adonisjs/lucid/services/db'
import { containingName } from '#helpers/like'

export type CustomerSuggestion = {
  id: string
  name: string
  /** Digits with country code (55...). */
  phone: string
  ordersCount: number
  lastOrderAt: string | null
}

/** Customers of a store, for the POS autocomplete. */
export default class CustomerService {
  /**
   * By name (contains, accent/case-insensitive) or by part of the phone
   * (3+ digits). Most recent customers first.
   */
  async search(storeId: string, term: string, limit = 8): Promise<CustomerSuggestion[]> {
    const text = term.trim()
    const digits = text.replace(/\D/g, '')
    if (text.length < 2 && digits.length < 3) return []

    const rows = await db
      .from('customers as c')
      .leftJoin('orders as o', 'o.customer_id', 'c.id')
      .where('c.store_id', storeId)
      .where((match) => {
        match.whereRaw(...containingName('c.name', text))
        if (digits.length >= 3) match.orWhere('c.phone', 'like', `%${digits}%`)
      })
      .groupBy('c.id', 'c.name', 'c.phone')
      .select('c.id', 'c.name', 'c.phone')
      .count('o.id as orders_count')
      .max('o.created_at as last_order_at')
      .orderByRaw('max(o.created_at) desc nulls last')
      .limit(limit)

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      phone: row.phone,
      ordersCount: Number(row.orders_count),
      lastOrderAt: row.last_order_at ? new Date(row.last_order_at).toISOString() : null,
    }))
  }
}
