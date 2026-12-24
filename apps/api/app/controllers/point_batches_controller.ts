import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import { created, ok, updated } from '#helpers/api_response'
import Store from '#models/store'
import { pointBatchView } from '#payments/point_view'
import PointService from '#services/point_service'
import { storeExistValidator, uuidValidator } from '#validators/common'
import { pointBatchValidator, pointSimulateValidator } from '#validators/point'

/**
 * One card machine charge for several "pagar depois" orders (ADR 0031). The
 * waiting ones are listed with the others (`PointController.pendingCharges`).
 */
@inject()
export default class PointBatchesController {
  constructor(private point: PointService) {}

  /** Sends the sum of what they owe to a machine. */
  async store({ params, request }: HttpContext) {
    const store = await this.loadStore(params)
    const { orderIds, amount, ...input } = await request.validateUsing(pointBatchValidator)
    const { payment, resumed } = await this.point.chargeTogether(store, orderIds, amount, {
      ...input,
      idempotencyKey: request.header('idempotency-key'),
    })
    return created(
      await this.view(store, payment.id, resumed),
      resumed ? 'Esta cobrança já estava na maquininha' : 'Cobrança enviada para a maquininha'
    )
  }

  /** The screen follows the charge; `?check=1` also asks Mercado Pago. */
  async show({ params, request }: HttpContext) {
    const { store, payment } = await this.batch(params)
    if (request.qs().check === '1') await this.point.check(null, store, payment)
    return ok(await this.view(store, payment.id))
  }

  async cancel({ params }: HttpContext) {
    const { store, payment } = await this.batch(params)
    await this.point.cancel(store, payment)
    return updated(await this.view(store, payment.id), 'Cobrança cancelada')
  }

  /** Development only: the pretend or virtual machine answers. */
  async simulate({ params, request }: HttpContext) {
    const { store, payment } = await this.batch(params)
    const { approve } = await request.validateUsing(pointSimulateValidator)
    await this.point.simulate(null, store, payment, approve)
    return updated(
      await this.view(store, payment.id),
      approve ? 'Pagamento aprovado (simulado)' : 'Pagamento recusado (simulado)'
    )
  }

  private async view(store: Store, paymentId: string, resumed = false) {
    const payment = await this.point.findBatch(store, paymentId)
    return pointBatchView(payment, {
      terminals: await this.point.enabledTerminals(store),
      simulated: this.point.simulatable(payment),
      resumed,
    })
  }

  private async loadStore(params: Record<string, string>) {
    return await Store.findOrFail(await storeExistValidator.validate(params.storeId))
  }

  private async batch(params: Record<string, string>) {
    const store = await this.loadStore(params)
    const paymentId = await uuidValidator.validate(params.paymentId)
    return { store, payment: await this.point.findBatch(store, paymentId) }
  }
}
