import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import OrderChannel from '#enums/order_channel'
import PaymentService from '#services/payment_service'
import { messageOnly, noStore, ok } from '#helpers/api_response'
import { publicOrder, publicOrderSummary } from '#orders/public_order'
import OrderService from '#services/order_service'
import OrderRepository from '#repositories/order_repository'
import PublicMenuService from '#services/public_menu_service'
import {
  lookupTokens,
  orderPushValidator,
  publicOrderValidator,
  publicPaymentValidator,
  waitQueryValidator,
} from '#validators/order'
import type Order from '#models/order'
import type Store from '#models/store'
import CustomerLoginService from '#services/customer_login_service'
import { customerLoginClaimValidator, customerLoginStartValidator } from '#validators/whatsapp'
import PushService from '#services/push_service'
import WaitTimeService from '#services/wait_time_service'
import AppException from '#exceptions/app_exception'
import OrderStatus from '#enums/order_status'
import ExpireUnpaidOrder from '#jobs/expire_unpaid_order'

/** Unauthenticated endpoints used by the customer-facing menu. */
@inject()
export default class PublicMenuController {
  constructor(
    private menus: PublicMenuService,
    private orders: OrderService,
    private orderRepo: OrderRepository,
    private payments: PaymentService,
    private login: CustomerLoginService,
    private push: PushService,
    private waits: WaitTimeService
  ) {}

  /** `?preview=1` (staff screens such as the POS) is not counted as a customer visit. */
  /** Public menus, for the sitemap. */
  async stores() {
    return ok(await this.menus.listStores())
  }

  async show({ params, request }: HttpContext) {
    const track = !request.input('preview')
    return ok(await this.menus.menu(params.slug, request.header('user-agent'), { track }))
  }

  /**
   * "Pronto em ~N min agora" for an open menu (no visit counted);
   * `?lines=<itemId>:<quantity>,…` for a bag (its pastries, not one).
   */
  async wait({ params, request }: HttpContext) {
    const lines = [request.qs().lines]
      .flat()
      .flatMap((value) => (typeof value === 'string' ? value.split(',') : []))
      .map((pair) => {
        const [itemId, quantity] = pair.split(':')
        return { itemId, quantity: Number(quantity) }
      })
    const input = await waitQueryValidator.validate({ lines })
    return ok(await this.menus.wait(params.slug, input.lines))
  }

  async placeOrder({ params, request }: HttpContext) {
    const store = await this.menus.findBySlug(params.slug)
    const input = await request.validateUsing(publicOrderValidator)

    if (!this.payments.checkoutMethods(store).includes(input.paymentMethod)) {
      throw new AppException('Esta forma de pagamento não está disponível.', 422)
    }

    // Online orders are paid next, on their tracking page (POST .../payments).
    const order = await this.orders.create(store.id, {
      ...input,
      channel: OrderChannel.ONLINE,
      idempotencyKey: request.header('idempotency-key'),
    })

    // Not paid in time: cancelled automatically (scheduled once per order).
    if (order.status === OrderStatus.PENDING_PAYMENT) await ExpireUnpaidOrder.scheduleFor(order)

    await order.load('history')
    return ok(await this.present(order, store))
  }

  /**
   * Every order of the verified phone behind the `Customer-Token` header
   * (ADR 0025), counter orders included.
   */
  async myOrders({ params, request }: HttpContext) {
    const store = await this.menus.findBySlug(params.slug)
    const session = await this.login.session(store.id, request.header('customer-token'))
    if (!session) {
      throw new AppException(
        'Entre de novo para ver seus pedidos.',
        401,
        'E_CUSTOMER_TOKEN_INVALID'
      )
    }
    const orders = await this.login.history(store.id, session.phone)
    return ok({
      customer: await this.login.customerOf(store.id, session.phone),
      orders: orders.map((order) => publicOrderSummary(order, store)),
    })
  }

  /**
   * Starts the history sign-in: `message` gives a code and a wa.me link to
   * send it from the customer's WhatsApp; `code` sends one to the phone.
   */
  async startLogin({ params, request, response }: HttpContext) {
    const store = await this.menus.findBySlug(params.slug)
    const input = await request.validateUsing(customerLoginStartValidator)
    // Its answer is never replayed (secrets): the key goes to the service,
    // which returns the same challenge to a retry instead of starting another.
    const key = request.header('idempotency-key')
    const challenge =
      input.method === 'code'
        ? await this.login.startByCode(store, input.phone!, key)
        : await this.login.startByMessage(store, key)
    // Carries the secret that claims the session: never replayed.
    noStore(response)
    return ok(challenge)
  }

  /** The browser asks for its session (polling, or with the code typed). */
  async claimLogin({ params, request, response }: HttpContext) {
    const store = await this.menus.findBySlug(params.slug)
    const input = await request.validateUsing(customerLoginClaimValidator)
    const result = await this.login.claim(
      store,
      params.challengeId,
      input.secret,
      input.code,
      request.header('idempotency-key')
    )
    noStore(response)
    return ok(result)
  }

  /** "Sair" on the history: the session ends (repeating it is harmless). */
  async signOut({ params, request }: HttpContext) {
    const store = await this.menus.findBySlug(params.slug)
    await this.login.signOut(store.id, request.header('customer-token'))
    return messageOnly('Você saiu do histórico neste aparelho.')
  }

  /** Live status of the orders this device placed (by their public tokens). */
  async lookupOrders({ request }: HttpContext) {
    // The query parser splits commas (`comma: true`): "a,b" arrives as a list.
    const tokens = [request.qs().tokens]
      .flat()
      .flatMap((value) => (typeof value === 'string' ? value.split(',') : []))
    const orders = await this.orderRepo.findManyByToken(lookupTokens(tokens))
    return ok(orders.map((order) => publicOrderSummary(order, order.store)))
  }

  async trackOrder({ params }: HttpContext) {
    const order = await this.orderRepo.findByToken(params.token)
    return ok(await this.present(order, order.store))
  }

  /**
   * "Avise quando ficar pronto": this browser (its Firebase Installation ID)
   * gets a push when the order is ready. The tracking token is the key; no
   * account. Repeating it is harmless.
   */
  async subscribeReady({ params, request }: HttpContext) {
    const { fid } = await request.validateUsing(orderPushValidator)
    const order = await this.orderRepo.findByToken(params.token)
    if (order.status === OrderStatus.COMPLETED || order.status === OrderStatus.CANCELLED) {
      throw new AppException('Este pedido já foi encerrado.', 409, 'E_ORDER_OVER')
    }
    if (!this.push.isEnabled) {
      // 409, not 503: it is the server's configuration, not a hiccup to retry.
      throw new AppException('Notificações indisponíveis nesta loja.', 409, 'E_PUSH_DISABLED')
    }
    await this.push.subscribeToOrder(order.id, fid)
    return messageOnly('Vamos avisar quando o pedido ficar pronto.')
  }

  async unsubscribeReady({ params, request }: HttpContext) {
    const { fid } = await request.validateUsing(orderPushValidator)
    const order = await this.orderRepo.findByToken(params.token)
    await this.push.unsubscribeFromOrder(order.id, fid)
    return messageOnly('Aviso desligado.')
  }

  /** Pays an order waiting for payment: Pix QR code or a tokenized card. */
  async payOrder({ params, request }: HttpContext) {
    const order = await this.orderRepo.findByToken(params.token)
    const input = await request.validateUsing(publicPaymentValidator)
    const key = request.header('idempotency-key')

    await this.payments.pay(order, order.store, {
      ...input,
      // Scoped to the order: the same browser key never pays another order.
      idempotencyKey: key ? `${order.id}:${key}` : undefined,
    })

    const fresh = await this.orderRepo.findByToken(params.token)
    return ok(await this.present(fresh, fresh.store))
  }

  /** The payer finished the bank's challenge: refresh the attempt from the gateway. */
  async syncPayment({ params }: HttpContext) {
    const order = await this.orderRepo.findByToken(params.token)
    await this.payments.sync(order, order.store)

    const fresh = await this.orderRepo.findByToken(params.token)
    return ok(await this.present(fresh, fresh.store))
  }

  /** Development fake gateway: approves the pending Pix. */
  async simulatePayment({ params }: HttpContext) {
    const order = await this.orderRepo.findByToken(params.token)
    await this.payments.simulateApproval(order)

    const fresh = await this.orderRepo.findByToken(params.token)
    return ok(await this.present(fresh, fresh.store))
  }

  /** The order as its tracking page shows it: checkout state and its live wait. */
  private async present(order: Order, store: Store) {
    return publicOrder(
      order,
      store,
      await this.checkoutState(order, store),
      await this.waits.forOrder(order, store)
    )
  }

  private async checkoutState(order: Order, store: Store) {
    return {
      payment: await this.payments.latestFor(order),
      methods: this.payments.onlineMethods(store),
    }
  }
}
