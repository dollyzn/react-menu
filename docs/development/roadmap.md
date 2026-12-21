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

- **Reviews**: the 5-star rating on the menu and store page is an
  intentional placeholder for a future review system (not backed by data).
- **"Pagar depois": several orders on the card machine at once.** Receiving
  2+ orders of one customer offers only the methods outside the system
  (cash, Pix, credit/debit on another machine): a machine charge belongs to
  one order (`payments.order_id`, external reference `<order id>_<attempt>`,
  the webhook, the expiry job, "Na maquininha", the refund on cancel). One
  card tap for the sum needs a batch charge (an ADR): a table linking the
  charge to its orders and each one's part, a receipt per order on approval,
  every order held (`E_CHARGE_WAITING`) while it waits, and a partial refund
  when one of them is cancelled later (an order marked "pagar depois" may
  still be in the queue).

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
- **The last Radix pieces in the web.** The drawers moved to Base UI
  (2026-12, PR #193); two remain: `components/ui/scroll-area.tsx`
  (`@radix-ui/react-scroll-area`, used only by the data table) and `cmdk` in
  `components/ui/command.tsx` (the data table's filters, view and sort menus, and the assistant settings'
  "add model" list), which carries Radix's Dialog. Move the scroll area to Base UI's
  `ScrollArea` (shadcn's base registry) and the command list to a Base UI
  `Combobox`/`Autocomplete`, then drop both packages.
- Ace commands that end before Redis connects (e.g. `--help`) crash with
  "Connection is closed" (exit 1): `@boringnode/transmit` starts its bus
  `subscribe` with `void` and never catches it. Reported in
  [boringnode/bus#73](https://github.com/boringnode/bus/issues/73).
