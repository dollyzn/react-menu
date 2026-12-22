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

### What Pipo can't do yet

Pipo (ADR 0023) reads and changes much of the store, but not all of it.
Gaps found on 2026-12-21, each a tool (or a group of tools) to add one PR
at a time, through the same services as the panel:

- **Orders and POS** (most used at the counter): move an order (preparing,
  ready, delivered), create a POS order or add items to one, a discount by
  hand or a surcharge, record a payment, mark "Pagar depois" and receive it
  (one or several orders of a customer), retry a refund that failed, look
  up customers, the kitchen queue.
- **Attendants**: they use only `menu_items`, `orders_now` and
  `store_status`; give them `find_orders` and `order_details` (their own
  board), and the order moves above when they exist.
- **Store operation**: the frying time (`fryMinutes`), the stalled-order
  alert, stock tracking on/off, paying at the counter on/off, the
  attendants' discount limit, kitchen batching lookahead; the profile
  (name, slug, phone, description; banner and logo need uploads).
- **Catalog**: categories (rename, description, reorder, delete, "goes to
  the kitchen"); items (create already on sale, move category, reorder,
  delete, photo); delete add-ons and choice groups; add-on photos.
- **Promotions and coupons**: edit their rules and delete them (today:
  create, pause, resume).
- **Inventory**: create, rename and delete ingredients, their unit,
  minimum stock and icon; an ingredient's movement history.
- **Card machine (Point)**: payment types, installments, ticket printing,
  "kitchen only after payment", waiting charges and which partner holds
  each machine. The card fee passed on (on/off, credit and debit %) is in
  the same endpoint as the Mercado Pago credentials: a tool must take only
  those three fields.
- **Partners**: create, edit the commission and cancel rules, pause,
  remove, the partner's catalog, undo a settlement, sales per order and
  past settlements.
- **WhatsApp**: the attendant's AI model (`attendantModel`); the inbox
  (read, reply, pause or resume the bot, archive, mark read).

Kept out on purpose: credentials and keys (Mercado Pago, the AI
providers), connecting or disconnecting WhatsApp, the team (who gets
access), one's own account and security, deleting the store.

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
