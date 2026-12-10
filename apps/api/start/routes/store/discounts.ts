import router from '@adonisjs/core/services/router'
import { managersOnly } from '#routes/store/shared'

const PromotionsController = () => import('#controllers/promotions_controller')
const CouponsController = () => import('#controllers/coupons_controller')

/** Promotions and coupons (ADR 0029): managers set them; the POS and the menu apply them. */
export default function registerStoreDiscountRoutes() {
  router
    .group(() => {
      router.get('/promotions', [PromotionsController, 'index']).as('promotions.index')
      router.post('/promotions', [PromotionsController, 'store']).as('promotions.store')
      router.get('/promotions/:promotionId', [PromotionsController, 'show']).as('promotions.show')
      router
        .put('/promotions/:promotionId', [PromotionsController, 'update'])
        .as('promotions.update')
      router
        .put('/promotions/:promotionId/paused', [PromotionsController, 'paused'])
        .as('promotions.paused')
      router
        .delete('/promotions/:promotionId', [PromotionsController, 'destroy'])
        .as('promotions.destroy')

      router.get('/coupons', [CouponsController, 'index']).as('coupons.index')
      router.post('/coupons', [CouponsController, 'store']).as('coupons.store')
      router.put('/coupons/:couponId', [CouponsController, 'update']).as('coupons.update')
      router.put('/coupons/:couponId/paused', [CouponsController, 'paused']).as('coupons.paused')
      router.delete('/coupons/:couponId', [CouponsController, 'destroy']).as('coupons.destroy')
    })
    .use(managersOnly)
}
