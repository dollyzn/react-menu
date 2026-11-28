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

- **One account per e-mail, whatever the case.** Lookups by e-mail ignore
  case (`User.findByEmail`), but the unique index on `users.email` and the
  validators' `unique` checks don't: two accounts that differ only by case
  could exist (an `ADMIN_USER` seeded with capitals). Check production for
  such pairs, merge them, then make `users_email_lower_index` unique and the
  validators compare with `sameText`.
- **Enforce the Content-Security-Policy.** The web sends it as
  `Content-Security-Policy-Report-Only` (`apps/web/lib/csp.ts`, nonce from
  `proxy.ts`); reports are logged by `/csp-report` (`docker compose logs web
  | grep csp-report`). Zod's `eval` probe, the only report so far, is gone
  since v1.0.1 (2026-11-07). Once Mercado Pago is set up in production and
  a Pix and a card payment (Brick, 3-D Secure) went through without
  reports, plus a few weeks of real traffic, switch the header to
  `Content-Security-Policy`.
- Ace commands that end before Redis connects (e.g. `--help`) crash with
  "Connection is closed" (exit 1): `@boringnode/transmit` starts its bus
  `subscribe` with `void` and never catches it. Reported in
  [boringnode/bus#73](https://github.com/boringnode/bus/issues/73).
