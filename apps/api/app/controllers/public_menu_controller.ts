import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import { itemQuantityPairs } from '#helpers/query_string_parser'
import { messageOnly, noStore, ok } from '#helpers/api_response'
import PublicMenuService from '#services/public_menu_service'
import PublicOrderService from '#services/public_order_service'
import CustomerLoginService from '#services/customer_login_service'
import CustomerSessionService from '#services/customer_session_service'
import {
  lookupTokens,
  orderPushValidator,
  publicOrderValidator,
  publicPaymentValidator,
  publicQuoteValidator,
  waitQueryValidator,
} from '#validators/order'
import { customerLoginClaimValidator, customerLoginStartValidator } from '#validators/customer'

/** Unauthenticated endpoints used by the customer-facing menu. */
@inject()
export default class PublicMenuController {
  constructor(
    private menus: PublicMenuService,
    private orders: PublicOrderService,
    private login: CustomerLoginService,
    private sessions: CustomerSessionService
  ) {}

  /** Public menus, for the sitemap. */
  async stores() {
    return ok(await this.menus.listStores())
  }

  /** `?preview=1` (staff screens such as the POS) is not counted as a customer visit. */
  async show({ params, request }: HttpContext) {
    const track = !request.input('preview')
    return ok(await this.menus.menu(params.slug, request.header('user-agent'), { track }))
  }

  /**
   * "Pronto em ~N min agora" for an open menu (no visit counted);
   * `?lines=<itemId>:<quantity>,…` for a bag (its pastries, not one).
   */
  async wait({ params, request }: HttpContext) {
    const input = await waitQueryValidator.validate({
      lines: itemQuantityPairs(request.qs().lines),
    })
    return ok(await this.menus.wait(params.slug, input.lines))
  }

  /**
   * The bag's totals: promotions and the coupon, as the order will be priced
   * (a 422 says why a coupon doesn't apply). The coupon's rules about the
   * phone's past orders are checked only by the order: here they would tell
   * anyone whether a number has ordered at the store.
   */
  async quote({ params, request, response }: HttpContext) {
    const store = await this.menus.findBySlug(params.slug)
    const input = await request.validateUsing(publicQuoteValidator)
    const quote = await this.orders.quote(store, input)
    // A read sent as POST: never kept for a replay (it changes with the menu).
    noStore(response)
    return ok(quote)
  }

  async placeOrder({ params, request }: HttpContext) {
    const store = await this.menus.findBySlug(params.slug)
    const input = await request.validateUsing(publicOrderValidator)
    return ok(await this.orders.place(store, input, request.header('idempotency-key')))
  }

  /**
   * Every order of the verified phone behind the `Customer-Token` header
   * (ADR 0025), counter orders included.
   */
  async myOrders({ params, request }: HttpContext) {
    const store = await this.menus.findBySlug(params.slug)
    return ok(await this.sessions.history(store, request.header('customer-token')))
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
    await this.sessions.signOut(store.id, request.header('customer-token'))
    return messageOnly('Você saiu do histórico neste aparelho.')
  }

  /** Live status of the orders this device placed (by their public tokens). */
  async lookupOrders({ request }: HttpContext) {
    // The query parser splits commas (`comma: true`): "a,b" arrives as a list.
    const tokens = [request.qs().tokens]
      .flat()
      .flatMap((value) => (typeof value === 'string' ? value.split(',') : []))
    return ok(await this.orders.lookup(lookupTokens(tokens)))
  }

  async trackOrder({ params }: HttpContext) {
    return ok(await this.orders.show(params.token))
  }

  /** "Avise quando ficar pronto": a push to this browser when the order is ready. */
  async subscribeReady({ params, request }: HttpContext) {
    const { fid } = await request.validateUsing(orderPushValidator)
    await this.orders.subscribeReady(params.token, fid)
    return messageOnly('Vamos avisar quando o pedido ficar pronto.')
  }

  async unsubscribeReady({ params, request }: HttpContext) {
    const { fid } = await request.validateUsing(orderPushValidator)
    await this.orders.unsubscribeReady(params.token, fid)
    return messageOnly('Aviso desligado.')
  }

  /** Pays an order waiting for payment: Pix QR code or a tokenized card. */
  async payOrder({ params, request }: HttpContext) {
    const input = await request.validateUsing(publicPaymentValidator)
    return ok(await this.orders.pay(params.token, input, request.header('idempotency-key')))
  }

  /** The payer finished the bank's challenge: refresh the attempt from the gateway. */
  async syncPayment({ params }: HttpContext) {
    return ok(await this.orders.syncPayment(params.token))
  }

  /** Development fake gateway: approves the pending Pix. */
  async simulatePayment({ params }: HttpContext) {
    return ok(await this.orders.simulatePayment(params.token))
  }
}
