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
- **Customers on the store's WhatsApp (ADR 0025 follow-up)**: today the
  webhook only reads a customer's message for the history sign-in
  (`CustomerLoginService.receiveMessage`); every other message is ignored
  and the store answers on its phone (coexistence) or not at all. Three
  steps, one PR (and an ADR) each:
  1. **Questions**: answer what the store already knows, with no AI.
     That covers whether it is open, its hours, the pickup time, the menu
     link and "where is my order" for the phone's own orders. It needs
     an inbound conversation model (`whatsapp_conversations`, the 24-hour
     customer service window: free-form replies only inside it, templates
     outside), a switch per store, and a quiet hand-over. When a person
     answers from the WhatsApp Business app (`smb_message_echoes`), the
     bot stops for that conversation.
  2. **Orders**: build the order in the chat from the public menu and send
     it through `OrderService` (rule 6: priced by the API, choices as
     `choices`). Payment happens on the tracking page link (Pix or card,
     ADR 0015), never in the chat. The phone is proven by the message
     itself, and an Idempotency-Key per conversation step prevents double
     orders.
  3. **AI chatbot**: the store's own model and keys (ADR 0023,
     `AssistantModels`) for free-form questions and ordering in plain
     words. It gets a customer tool set, separate from the staff
     assistant's: the public menu, the phone's own orders, and placing an
     order. It has no staff data, and its answers show no other customer.
     Customers are untrusted input, so the tools enforce every rule and
     the prompt enforces none. It has its own daily limit and cost line,
     answers only inside the service window, and a person can take over
     at any time.

  The staff assistant already reads and changes the WhatsApp settings
  (`whatsapp_status`, `update_whatsapp_settings`). It can't talk to
  customers, and it says so.

## Technical

- **e2e signs in once.** Almost every spec signs in through the page
  (password, e-mail code, a full page load), about 135 times per run. Sign
  in once in a setup project and reuse the session (`storageState`) in the
  specs that don't test signing in; the run is serial (one worker, a shared
  store), so that time adds up.
- **Enforce the Content-Security-Policy.** The web sends it as
  `Content-Security-Policy-Report-Only` (`apps/web/lib/csp.ts`, nonce from
  `proxy.ts`); `/csp-report` logs each report and, since 2026-11-28, puts it
  on its trace too, so they show in Grafana Cloud: Tempo,
  `{resource.service.name="react-menu-web" && name="POST /csp-report"}`,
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
