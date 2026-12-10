import router from '@adonisjs/core/services/router'
import {
  customerLoginClaimThrottle,
  customerLoginThrottle,
  orderThrottle,
  paymentSyncThrottle,
  quoteThrottle,
  throttle,
} from '#start/limiter'

const PublicMenuController = () => import('#controllers/public_menu_controller')

/** Customer-facing endpoints: no login, rate limited per IP. */
export default function publicRoutes() {
  router
    .group(() => {
      router.get('/stores', [PublicMenuController, 'stores']).as('public.stores')
      router.get('/menu', [PublicMenuController, 'show']).as('public.menu.default')
      router.get('/menu/:slug', [PublicMenuController, 'show']).as('public.menu')
      router.get('/menu/:slug/wait', [PublicMenuController, 'wait']).as('public.menu.wait')
      // The bag's totals with promotions and a coupon (ADR 0029).
      router
        .post('/menu/:slug/quote', [PublicMenuController, 'quote'])
        .as('public.menu.quote')
        .use(quoteThrottle)
      router
        .post('/menu/:slug/orders', [PublicMenuController, 'placeOrder'])
        .as('public.orders.store')
        .use(orderThrottle)
      router
        .get('/menu/:slug/my-orders', [PublicMenuController, 'myOrders'])
        .as('public.orders.mine')
      // History sign-in by WhatsApp (ADR 0025).
      router
        .post('/menu/:slug/customer-login', [PublicMenuController, 'startLogin'])
        .as('public.customerLogin.start')
        .use(customerLoginThrottle)
      router
        .post('/menu/:slug/customer-login/:challengeId', [PublicMenuController, 'claimLogin'])
        .as('public.customerLogin.claim')
        .where('challengeId', router.matchers.uuid())
        .use(customerLoginClaimThrottle)
      router
        .delete('/menu/:slug/customer-session', [PublicMenuController, 'signOut'])
        .as('public.customerLogin.signOut')
      router.get('/orders', [PublicMenuController, 'lookupOrders']).as('public.orders.lookup')
      router
        .get('/orders/:token', [PublicMenuController, 'trackOrder'])
        .as('public.orders.show')
        .where('token', router.matchers.uuid())
      router
        .post('/orders/:token/payments', [PublicMenuController, 'payOrder'])
        .as('public.orders.pay')
        .where('token', router.matchers.uuid())
        .use(orderThrottle)
      // "Avise quando ficar pronto" (web push to this browser).
      router
        .post('/orders/:token/push', [PublicMenuController, 'subscribeReady'])
        .as('public.orders.push.subscribe')
        .where('token', router.matchers.uuid())
      router
        .delete('/orders/:token/push', [PublicMenuController, 'unsubscribeReady'])
        .as('public.orders.push.unsubscribe')
        .where('token', router.matchers.uuid())
      // After a 3-D Secure challenge: read the attempt from the gateway now.
      router
        .post('/orders/:token/payments/sync', [PublicMenuController, 'syncPayment'])
        .as('public.orders.pay.sync')
        .where('token', router.matchers.uuid())
        .use(paymentSyncThrottle)
      // Development fake gateway only (404 otherwise).
      router
        .post('/orders/:token/payments/simulate', [PublicMenuController, 'simulatePayment'])
        .as('public.orders.pay.simulate')
        .where('token', router.matchers.uuid())
    })
    .prefix('/public')
    .use(throttle)
}
