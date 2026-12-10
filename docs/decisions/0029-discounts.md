# 0029. Promotions, coupons and discounts by hand, priced by the API

- Status: Accepted
- Date: 2026-12-10

## Context

Stores asked for three ways to sell for less: a lower price for some items
at some hours ("happy hour do pastel"), a code a customer brings from a
campaign, and the cashier taking something off for a regular or a problem
with an order. Orders are priced by the API (AGENTS.md rule 6), revenue
reports sum `orders.total`, and payments (Pix, card, the card machine,
"pagar depois") all charge what the order says it costs. Whatever we add
had to keep those true.

## Decision

**One money model for an order:**
`total = subtotal − coupon_discount − manual_discount`, with `subtotal` the
items as sold. A check constraint keeps the discounts within the subtotal.
Card fees, receipts, `amountDue` and every report follow `total` as before.

1. **Promotions** (`promotions`, managers): percent or R$ off the item's
   own price (not its add-ons or picks), for named items and/or whole
   categories, on some weekdays (0 = Sunday, like opening hours), in an
   `HH:mm` window (end excluded, past midnight allowed), between business
   dates, or paused. They lower the line's `unit_price` and the line keeps
   `list_unit_price`, `promotion_id` and `promotion_name`, so reports can
   tell what a promotion gave away. The best one wins; they never stack.
   The public menu shows the effective `price` with `listPrice` and the
   promotion's label and end. Partner sales (ADR 0024) never get them: the
   commission was agreed on the menu price.
2. **Coupons** (`coupons`, managers): a code unique per store, percent
   (with an optional cap) or R$ off the subtotal, with an optional
   minimum, dates, total uses, uses per phone and "first order only". Uses
   are orders not cancelled, counted inside the order's transaction, which
   already locks the store row: two customers can't take the last use. A
   used coupon can't be deleted (409 `E_COUPON_USED_IN_ORDERS`), only
   paused, so old orders keep pointing at it. Online and at the POS; never
   for partners.
3. **Discounts by hand** (POS, and "Dar desconto" on the board for an unpaid
   counter order): percent or R$, with a reason, after the coupon.
   Managers have no limit; attendants up to `stores.attendant_discount_limit`
   percent of the subtotal (default 10; 0 = managers only), 403
   `E_DISCOUNT_LIMIT`. On the board it is refused once anything was
   received or a machine charge waits: a discount is not a refund.
4. **Quotes** (`POST /public/menu/:slug/quote`, `POST /stores/:id/orders/quote`)
   price a bag exactly as the order will, so the checkout and the POS show
   the discount, or why a coupon doesn't apply (`E_COUPON_*`), before
   sending. An order that costs nothing is paid on creation and goes
   straight to the kitchen.

## Consequences

- Clients never send prices or discount amounts, only codes and the
  discount's rule; the POS sends the total it showed (`amount`) when the
  ticket has a discount, so a coupon that changed meanwhile is a 409, not a
  surprise.
- Revenue stays `total`: reports gained a "Descontos" block (coupons, by
  hand, promotions, the top coupons and promotions) instead of a second
  revenue figure.
- A promotion starting or ending changes prices without a `menu.changed`
  event; screens pick it up on their next menu read (the customer menu
  every 2 minutes, the POS when it refetches), and the order is priced by
  the API anyway.
- Pipo (ADR 0023) lists promotions and coupons, creates them and pauses or
  resumes them, always through an approval card that shows the prices
  before and during the promotion, or the coupon as customers will see it.
  He never gives a discount by hand: that stays with the person at the
  counter, under the store's limit.
- Not done: stacking promotions, buy-X-get-Y, discounts per line at the
  POS, coupons limited to some items. Each would need its own rule in
  `#discounts/*` and a column on the order lines.
