/*
|--------------------------------------------------------------------------
| Routes file
|--------------------------------------------------------------------------
|
| The routes file is used for defining the HTTP routes.
|
*/

import router from '@adonisjs/core/services/router'
import transmit from '@adonisjs/transmit/services/main'
import { middleware } from '#start/kernel'

import healthRoutes from '#routes/health'
import authRoutes from '#routes/auth'
import accountRoutes from '#routes/account'
import e2eRoutes from '#routes/e2e'
import usersRoutes from '#routes/user'
import adminRoutes from '#routes/admin'
import notificationsRoutes from '#routes/notifications'
import publicRoutes from '#routes/public'
import paymentRoutes from '#routes/payments'
import whatsappWebhookRoutes from '#routes/whatsapp'
import registerStoreCreateRoute from '#routes/store/store_create'
import registerStoreDetailRoutes from '#routes/store/store_detail'
import registerStoreDashboardRoutes from '#routes/store/dashboard'
import registerStoreCategoryRoutes from '#routes/store/categories'
import registerStoreItemRoutes from '#routes/store/items'
import registerStoreAddonRoutes from '#routes/store/addons'
import registerStoreInventoryRoutes from '#routes/store/inventory'
import registerStoreOrderRoutes from '#routes/store/orders'
import registerStoreMemberRoutes from '#routes/store/members'
import registerStoreReportRoutes from '#routes/store/reports'
import registerStorePointRoutes from '#routes/store/point'
import registerStoreAssistantRoutes from '#routes/store/assistant'
import registerStorePartnerRoutes from '#routes/store/partners'
import registerPartnerAreaRoutes from '#routes/store/partner_area'
import registerStoreWhatsAppRoutes, {
  registerStoreConversationRoutes,
} from '#routes/store/whatsapp'
import registerStoreDiscountRoutes from '#routes/store/discounts'
import { authThrottle } from '#routes/store/shared'

healthRoutes()

// Guests may connect (order tracking); each channel authorizes itself in start/transmit.ts.
transmit.registerRoutes((route) => {
  route.use(middleware.silentAuth())
})

router
  .group(() => {
    router
      .group(() => {
        authRoutes()
        accountRoutes()
        e2eRoutes()
        usersRoutes()
        adminRoutes()
        notificationsRoutes()

        publicRoutes()
        paymentRoutes()
        whatsappWebhookRoutes()
        registerStoreCreateRoute()

        router
          .group(() => {
            registerStoreDetailRoutes()
            registerStoreDashboardRoutes()
            registerStoreCategoryRoutes()
            registerStoreItemRoutes()
            registerStoreAddonRoutes()
            registerStoreInventoryRoutes()
            registerStoreMemberRoutes()
            registerStoreReportRoutes()
            registerStoreOrderRoutes()
            registerStorePointRoutes()
            registerStoreAssistantRoutes()
            registerStorePartnerRoutes()
            registerStoreWhatsAppRoutes()
            registerStoreConversationRoutes()
            registerStoreDiscountRoutes()
            registerPartnerAreaRoutes()
          })
          .prefix('/stores/:storeId')
          .use([...authThrottle, middleware.storeAccess()])
      })
      .prefix('/v1')
  })
  .prefix('/api')
