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
- A promotion starting or ending changes prices with no write behind it:
  the `AnnouncePromotionWindows` job (every minute) broadcasts
  `menu.changed` to the stores whose promotion window turned since its last
  run, so screens read the menu again at once; the order is priced by the
  API anyway.
- Pipo (ADR 0023) lists promotions and coupons, creates them and pauses or
  resumes them, always through an approval card that shows the prices
  before and during the promotion, or the coupon as customers will see it.
  He never gives a discount by hand: that stays with the person at the
  counter, under the store's limit.
- Not done: stacking promotions. Buy-X-get-Y and coupons limited to some
  items came later (addendum below).

## Addendum (2026-12): surcharges and discounts per line

- **Surcharge ("Adicional")**: the staff add a value to an order, in R$ or
  a percent of the subtotal, with a reason (packaging, a service fee, an
  item off the menu): `orders.surcharge`, `surcharge_reason`,
  `surcharge_by_id`. Any front-of-house member, with no limit: it is
  money in, not given away. On the POS ticket and, like the discount, on
  the board's unpaid counter orders (`PUT /orders/:id/surcharge`). Never on
  a partner's sale. `total = subtotal − coupon − discount by hand +
  surcharge`; reports keep it apart from the discounts ("Acréscimos").
- **Discount per line (POS)**: `lines[].discount` on a new POS order (not
  when adding items to one), kept on the line (`order_items.discount`,
  `discount_reason`; the line's `total` is net, so the subtotal is the
  lines after their discounts). It coexists with the order's discount: for
  attendants both together stay within the store's limit, counted over
  the order before them. Reports count it with the discounts by hand.

## Addendum (2026-12): "Leve N, pague M" and coupons for some items

- **"Leve N, pague M"** is a promotion kind (`promotions.kind` `bundle`,
  `buy_quantity`/`pay_quantity`, 2 ≤ N ≤ 20, 1 ≤ M < N), on items or
  categories with the same days and hours as a price promotion. Of every N
  units it covers in the order, the N − M cheapest by list price go free;
  add-ons are still paid. The pure `applyBundles` (`#discounts/promotions`)
  takes the bundle that gives the most (a tie: the smaller id, on both
  sides), claims its lines and repeats, so a line is never in two bundles;
  a bundle only wins over a price promotion when it gives more (no
  stacking), and a line with a price promotion that gets no free unit
  keeps it unless its units complete a group. A claimed line is sold at its list
  price and keeps what went free in `order_items.promotion_discount`
  (snapshotted with the promotion's name); its `total` is net, so the
  subtotal and the coupon see it already. Items added to an order count
  only among themselves. Reports add it to the promotions' savings. The
  public menu lists the bundles covering each item (`bundles`), and the
  web mirrors the rule (`lib/bundles.ts`) for the bag and the POS ticket,
  which the API's quote and `amount` check confirm.
- **Coupons for some items**: a coupon may name items and categories
  (`coupons.scoped`, `coupon_items`, `coupon_categories`; another store's
  id is 422 `E_INVALID_COUPON_TARGET`). The flag is the coupon's own:
  when its items and categories are all deleted it covers nothing, never
  the whole order. Its discount is taken from the eligible
  lines only (`eligibleSubtotal`, after their promotions); the minimum
  still counts the whole order. With no line it covers it is refused with
  422 `E_COUPON_NOT_ELIGIBLE` (a covered line that came out free still
  counts); the POS keeps it on the ticket as "sem os itens do cupom" and
  doesn't send it.
