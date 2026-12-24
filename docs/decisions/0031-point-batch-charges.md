# 0031. One card machine charge for several "pagar depois" orders

- Status: Accepted (extends 0020)
- Date: 2026-12-24

## Context

A customer who pays later often settles several orders at once. Receiving
them together worked only for money taken outside the system (cash, Pix,
another machine): a charge on the store's Mercado Pago machine belonged to
one order (`payments.order_id`), so three orders meant three card taps.

A charge for the sum raises the question of giving part of it back. Mercado
Pago refunds a machine charge only whole: for Point, the refund "será sempre
uma devolução total do valor da order"
([docs](https://www.mercadopago.com.br/developers/pt/docs/mp-point/payment-processing)).
Partial refunds exist only for online orders.

## Decision

- **Only orders already handed over** are charged together (409
  `E_NOT_DELIVERED`). They can't be cancelled, get items nor change price,
  so no part of the charge ever has to go back. They are also unpaid, "pagar
  depois" and of one customer, as when received together. Partners' orders
  are left out.
- **An attempt with no order of its own**: `payments.order_id` is null and
  `payment_orders` has each order's part. What works on one order's attempts
  (its refund, its latest attempt, the tracking page) never sees the charge.
  `order_receipts` is unique per payment **and** order, and the order's
  `mercado_pago_payment_id` stays empty.
- **Held before it is sent**: the orders are locked (in id order), checked
  and the attempt saved in one transaction; only then does Mercado Pago get
  it. While it waits, none of them can be received or charged another way
  (409 `E_CHARGE_WAITING`), unlike a one-order charge, where cash is allowed
  and the late approval is refunded: here that would undo all the others.
- **No charge is lost**: the external reference is the attempt's id, which
  comes from the request's idempotency key. When the answer is lost the
  orders are free again (`no_answer`), a retry sends the very same charge,
  and the webhook finds the attempt by the reference. It can't be cancelled
  while it is being sent (409 `E_CHARGE_SENDING`).
- **Against a one-order charge sent at the same moment**: that one looks
  again, under the order's lock, once it is saved, and is taken back if a
  charge for several has the order.
- **All or nothing**: the approval and a receipt per order are saved in one
  transaction, so it never reads as approved before the orders are paid. If any of them no longer owes its part (received another way
  after the charge ran out of time), none is recorded and the whole charge
  goes back (`RefundDuplicatePayment`); until then it reads `approved` with
  the detail `not_needed`.
- **Its own routes**, `/stores/:storeId/point/batches`, for managers, like
  the rest of receiving "pagar depois". While it waits, `GET /point/charges`
  lists it with the others (`order` null, `orders` instead), so the front of
  house knows why a machine is taken.

## Alternatives considered

- **Orders still on the board too**: cancelling one would need its part given
  back by hand and that recorded. Left out until the counter misses it.
- **Refund it all and charge the rest again** when one is cancelled: the
  customer is no longer there to tap the card.
- **One of the orders as the charge's owner**: cancelling or refunding that
  one would act on everybody's money.

## Consequences

- An order still on the board is received on its own, or together in cash,
  Pix or on another machine.
- When Mercado Pago took a charge, its answer was lost and nobody sent it
  again, only the webhook tells us it was paid: Mercado Pago documents no
  search for machine charges by reference. The "Order (Mercado Pago)"
  webhook, already required in production, matters more here.
- A payment may have several receipts: look them up by payment and order.
- Reverting the migration deletes the charges for several orders; their
  receipts stay, without the link to the payment.
