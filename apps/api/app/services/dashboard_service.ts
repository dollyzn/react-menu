import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { ingredientBadge } from '#kitchen/ingredient_icons'
import ReportRepository from '#repositories/report_repository'
import StoreRepository from '#repositories/store_repository'
import InventoryService from '#services/inventory_service'
import { averageTicket, conversion, menuHealth, paceSeries, roundedMinutes } from '#reports/sales'

/** How many days of visits the overview's chart shows. */
const VISIT_DAYS = 14

@inject()
export default class DashboardService {
  constructor(
    private reports: ReportRepository,
    private stores: StoreRepository,
    private inventory: InventoryService
  ) {}

  /**
   * The store today, live: sales against the same weekday last week (up to
   * the same time), the pace per hour, the order queue, the kitchen time,
   * the online menu's visits and conversion, stock alerts and the menu's
   * health (paused, sold out, no photo).
   */
  async today(storeId: string) {
    const store = await this.stores.requireById(storeId)
    const now = DateTime.now().setZone(BUSINESS_TIMEZONE)
    const today = now.toISODate()!
    const lastWeek = now.minus({ weeks: 1 })
    const lastWeekDate = lastWeek.toISODate()!
    const visitsFrom = now.startOf('day').minus({ days: VISIT_DAYS - 1 })

    const [
      current,
      before,
      hoursToday,
      hoursLastWeek,
      onlineOrders,
      queue,
      prep,
      visitsToday,
      visitsLastWeek,
      visitDays,
      topItems,
      lowStock,
      items,
      capacities,
    ] = await Promise.all([
      this.reports.totalsInStore(storeId, { from: today, to: today }),
      this.reports.totalsInStore(storeId, { from: lastWeekDate, to: lastWeekDate }, lastWeek),
      this.reports.revenueByHourInStore(storeId, today),
      this.reports.revenueByHourInStore(storeId, lastWeekDate),
      this.reports.onlineOrdersInStore(storeId, today),
      this.reports.queueInStore(storeId, today),
      this.reports.prepTimeInStore(storeId, today),
      this.reports.visitsInStore(storeId, now.startOf('day'), now),
      this.reports.visitsInStore(storeId, lastWeek.startOf('day'), lastWeek),
      this.reports.visitsByDayInStore(storeId, visitsFrom),
      this.reports.itemsInStore(storeId, { from: today, to: today }, 5),
      store.inventoryEnabled ? this.reports.lowStockInStore(storeId) : Promise.resolve([]),
      this.reports.menuItemsInStore(storeId),
      this.inventory.capacities(store),
    ])

    return {
      date: today,
      generatedAt: now.toISO(),
      sales: {
        revenue: current.revenue,
        orders: current.orders,
        averageTicket: averageTicket(current.revenue, current.orders),
        lastWeek: before,
      },
      pace: paceSeries(hoursToday, hoursLastWeek, now.hour),
      queue,
      kitchen: { averageMinutes: roundedMinutes(prep.minutes), orders: prep.orders },
      visits: {
        today: visitsToday,
        lastWeek: visitsLastWeek,
        onlineOrders,
        conversion: conversion(onlineOrders, visitsToday),
        daily: Array.from({ length: VISIT_DAYS }, (_, offset) => {
          const date = visitsFrom.plus({ days: offset }).toISODate()!
          return { date, visits: visitDays.get(date) ?? 0 }
        }),
      },
      topItems: topItems.map(({ name, quantity }) => ({ name, quantity })),
      lowStock: lowStock.map((row) => ({
        id: row.id,
        name: row.name,
        unit: row.unit,
        badge: ingredientBadge(row.name, {
          icon: row.icon,
          iconColor: row.icon_color,
          iconLabel: row.icon_label,
        }),
        stockQuantity: Number(row.stock_quantity),
        minStock: Number(row.min_stock),
      })),
      menu: menuHealth(items, capacities.items),
      store: { isOpen: store.isOpen, closesAt: store.closesAt, opensAt: store.opensAt },
    }
  }
}
