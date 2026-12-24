import router from '@adonisjs/core/services/router'
import { frontOfHouse, managersOnly } from '#routes/store/shared'

const PointController = () => import('#controllers/point_controller')
const PointBatchesController = () => import('#controllers/point_batches_controller')

/** Mercado Pago Point card machines (ADR 0020). */
export default function registerStorePointRoutes() {
  router.get('/point', [PointController, 'show']).as('point.show').use(frontOfHouse)
  router
    .get('/point/terminals', [PointController, 'terminals'])
    .as('point.terminals')
    .use(managersOnly)
  router
    .put('/point/settings', [PointController, 'updateSettings'])
    .as('point.settings')
    .use(managersOnly)
  router.post('/point/terminals', [PointController, 'enable']).as('point.enable').use(managersOnly)
  router
    .put('/point/terminals/:terminalId/partner', [PointController, 'assignPartner'])
    .as('point.assignPartner')
    .use(managersOnly)
  router
    .delete('/point/terminals/:terminalId', [PointController, 'disable'])
    .as('point.disable')
    .use(managersOnly)

  router
    .get('/point/charges', [PointController, 'pendingCharges'])
    .as('point.pendingCharges')
    .use(frontOfHouse)
  router
    .post('/orders/:orderId/point-charges', [PointController, 'charge'])
    .as('point.charge')
    .use(frontOfHouse)
  router
    .get('/orders/:orderId/point-charges/:paymentId', [PointController, 'showCharge'])
    .as('point.showCharge')
    .use(frontOfHouse)
  router
    .post('/orders/:orderId/point-charges/:paymentId/cancel', [PointController, 'cancelCharge'])
    .as('point.cancelCharge')
    .use(frontOfHouse)
  router
    .post('/orders/:orderId/point-charges/:paymentId/simulate', [PointController, 'simulate'])
    .as('point.simulate')
    .use(frontOfHouse)

  // One charge for several "pagar depois" orders (ADR 0031): managers, like
  // receiving them; the front of house sees which machine is taken.
  router
    .get('/point/batches', [PointBatchesController, 'index'])
    .as('point.batches.index')
    .use(frontOfHouse)
  router
    .post('/point/batches', [PointBatchesController, 'store'])
    .as('point.batches.store')
    .use(managersOnly)
  router
    .get('/point/batches/:paymentId', [PointBatchesController, 'show'])
    .as('point.batches.show')
    .use(managersOnly)
  router
    .post('/point/batches/:paymentId/cancel', [PointBatchesController, 'cancel'])
    .as('point.batches.cancel')
    .use(managersOnly)
  router
    .post('/point/batches/:paymentId/simulate', [PointBatchesController, 'simulate'])
    .as('point.batches.simulate')
    .use(managersOnly)
}
