# 0026. Live wait time from the kitchen's pace, and stalled orders

- Status: Accepted
- Date: 2026-12-04

## Context

Customers saw a fixed "Retirada em ~20 min" (`stores.pickup_eta_minutes`),
the same at 3 p.m. with an empty kitchen and at 7 p.m. with thirty pastries
in the queue. The kitchen display already knows the queue (units still to
make per order), but nothing recorded how fast the kitchen works:
`order_items.prepared_quantity` is a counter without timestamps.

The kitchen marks a pastry done ("Fiz 1", "Fiz todos") when it is
assembled, before frying, so the time a pastry takes to reach the counter is
longer than what the kitchen's taps show.

On the orders board, an order nobody touches (forgotten ticket, missed
batch) looked like any other.

## Decision

- **Each tap is logged** in `kitchen_events` (store, units made, time), from
  `OrderService.prepareUnits`; undoing a tap is not logged.
- **The pace is learned, not configured** (`app/kitchen/wait_estimate.ts`,
  pure): the gap before each tap divided by the units it marked, over the
  last 7 days. A sample counts only while the kitchen is busy, judged per
  pastry: at most 6 minutes per pastry ("Fiz todos" of six after 12 minutes
  counts, one pastry after 12 minutes is a quiet spell), and never across a
  gap of more than 45 minutes. Taps up to 20 seconds apart are one burst
  (a cook marking several batches in a row, a double tap): their pastries
  were made in the gap before the first. The median of the samples is the
  pace (at least 0.2 minutes per pastry), used once there are 10. The demo
  seed gives the development store yesterday's rush, so its wait is live.
  Taps are stamped after the transaction's locks (`KitchenRepository`), not
  with the column's default (the transaction's start).
- **The wait** is the pastries still to make ahead of the order (orders in
  the queue or being made, in arrival order) plus its own, times the pace,
  plus the store's **frying minutes** (`stores.fry_minutes`, default 5,
  configurable 0–60 in "Pedidos e cozinha"). The frying time is a setting
  rather than learned, because nothing in the system sees frying. Without a
  pace yet, the store's fixed `pickup_eta_minutes` is used and the estimate
  says it isn't live (`WaitEstimate.live`).
- **Where it shows**: the customer's menu (`store.wait`, also on the
  refreshes not counted as visits, refreshed every minute through
  `GET /public/menu/:slug/wait`; a closed store shows its fixed estimate,
  and so does the page when that request fails), the bag (the same endpoint
  with the bag's lines, one per item, so its own pastries count and drinks
  don't), the tracking page (`order.wait`,
  as "Pronto em ~N min · por volta das HH:mm"), the payment receipt e-mail
  (nothing about pickup once the order was handed over) and the WhatsApp notice (`previsao`). It is computed on each read and
  never stored on the order.
- **Stalled orders**: `orders.moved_at` is set on every status change and
  whenever a pastry of the order is made (an undo is not progress;
  backfilled from the status history). On the board, an order in the queue or being made whose
  `moved_at` is older than `stores.stalled_after_minutes` (default 15,
  3–240, null turns it off) pulses and says "Parado há N min". An order
  still in the queue counts from the later of its own move and the
  kitchen's last move on the board (an order being made or ready): in a
  rush it is waiting its turn, not forgotten.

## Alternatives considered

- **A fixed minutes-per-pastry setting**: simple, but every store would have
  to guess it, and it wouldn't follow the kitchen on a slow or a fast day.
- **Average "received → ready" time of recent orders**: it already includes
  the time spent waiting in the queue, so it grows with the queue it is
  meant to predict and ignores how many pastries are ahead.
- **Learning frying from the "ready → handed over" time**: that time is
  mostly the customer arriving, not frying.
- **Storing the estimate on the order**: it would go stale as the queue
  moves; reading it live costs two small queries.

## Consequences

- The estimate only becomes live after the kitchen has used the display for
  a while (10 taps close together); until then nothing changes for
  customers.
- Batching identical pastries (ADR 0009, `kitchenBatchLookahead`) can make an
  order come out earlier than its place in the queue: the estimate is an
  upper bound in that case, which is the safer error.
- A kitchen that taps "Fiz todos" for a big batch long after making the
  first ones still gives a fair pace (gap divided by units); one that taps
  only at the end of a rush longer than 45 minutes gives no sample.
- `kitchen_events` grows by one row per tap; only the last 500 rows of the
  last 7 days are read.
