# Roadmap and known gaps

Known gaps and next steps, kept current. Items move to an ADR or a PR when
they are picked up; done items leave this file (see the git history).

## Next up (in order)

Manual testing of the current build comes first; then the next item is
picked from Product below, one PR at a time.

## Standby (decided not to do for now)

- **A second payment gateway** (Asaas, Pagar.me, Stripe…): we stay with
  Mercado Pago. `PaymentGateway` keeps the door open.
- **Customer verification**: customers identify with name + phone only;
  consider WhatsApp/SMS OTP if fake orders become a problem.
- **Delivery and table service**: only pickup at the counter, by design;
  not planned for this project.

## Product

- **Discounts, next steps (ADR 0029)**: buy-X-get-Y ("Leve N, pague M")
  and coupons limited to some items or categories.
- **Reviews**: the 5-star rating on the menu and store page is an
  intentional placeholder for a future review system (not backed by data).
- **WhatsApp order notices, asked first (ADR 0025)**: instead of sending
  every notice the customer ticked at checkout, send one template when the
  order arrives ("Recebemos seu pedido… Quer acompanhar o andamento por
  aqui?") with quick-reply buttons (Sim / Não). Only a "Sim" turns the
  other notices on for that order; their reply also opens the 24-hour
  service window, inside which the later notices cost nothing (free-form
  messages, or utility templates sent while the window is open). Saves
  the stores the utility templates nobody wanted. Inside the window the
  notices can be free-form text instead of templates, so they can be laid
  out properly (the items one per line, the total, the pickup time), which
  a template variable can't (it never holds line breaks); outside it they
  fall back to the templates. A Meta catalog or Flows
  for picking items is not planned: the menu link with its preview does
  the job without a second catalog to keep in sync.

## Technical

- **Enforce the Content-Security-Policy.** The web sends it as
  `Content-Security-Policy-Report-Only` (`apps/web/lib/csp.ts`, nonce from
  `proxy.ts`); `/csp-report` logs each report and, since 2026-11-28, puts it
  as a span too, so they show in Grafana Cloud: Tempo,
  `{resource.service.name="react-menu-web" && name="csp-violation"}`,
  attributes `csp.directive`, `csp.blocked`, `csp.page`. The 41 reports of
  2026-11-14 to 28 came from the panel: Zod's `Function("")` probe, run by a
  schema built before `z.config({ jitless: true })` (fixed: the config is in
  `instrumentation-client.ts`, before any app code). A production build
  passing every panel and menu page reports nothing else. Once Mercado Pago
  is set up in production and a Pix and a card payment (Brick, 3-D Secure)
  went through, and a week of real traffic shows no reports, switch the
  header to `Content-Security-Policy`.
- Ace commands that end before Redis connects (e.g. `--help`) crash with
  "Connection is closed" (exit 1): `@boringnode/transmit` starts its bus
  `subscribe` with `void` and never catches it. Reported in
  [boringnode/bus#73](https://github.com/boringnode/bus/issues/73).
