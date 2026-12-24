# Architecture Decision Records

Decisions that are hard to reverse or that shape how code is written.
Add a new file `NNNN-short-title.md` using the template below; never rewrite
an accepted ADR, supersede it with a new one.

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-monorepo-pnpm-workspaces.md) | Monorepo with pnpm workspaces, no Turborepo | Accepted |
| [0002](0002-session-opaque-tokens-in-httponly-cookie.md) | Sessions: opaque access tokens in an httpOnly cookie | Accepted |
| [0003](0003-tenant-isolation-by-store-membership.md) | Tenant isolation by store membership, closed staff signup | Accepted |
| [0004](0004-realtime-with-transmit-sse.md) | Realtime with Transmit (SSE) instead of Socket.IO | Accepted |
| [0005](0005-type-only-contracts-package.md) | Type-only shared contracts package | Accepted |
| [0006](0006-persisted-notifications-with-typed-templates.md) | Persisted notifications with typed templates | Accepted |
| [0007](0007-e2e-tests-fail-on-console-warnings.md) | E2E tests fail on browser console warnings | Accepted |
| [0008](0008-web-push-with-fcm-installation-ids.md) | Web push with FCM, addressed by installation ID | Accepted |
| [0009](0009-orders-kitchen-batching-and-inventory.md) | Orders, kitchen batching and recipe-based inventory | Accepted |
| [0010](0010-store-roles.md) | Roles inside a store | Accepted |
| [0011](0011-mercado-pago-per-store.md) | Online payment with Mercado Pago, per store | Superseded by 0015 |
| [0012](0012-two-installable-apps.md) | Two installable apps: customer menu and staff panel | Accepted |
| [0013](0013-idempotent-writes.md) | Idempotent writes for unstable networks | Accepted |
| [0014](0014-customer-history-token.md) | Customer order history across devices without accounts | Superseded by 0025 |
| [0015](0015-in-app-checkout.md) | In-app checkout with payment gateways (Pix, card) | Accepted (Mercado Pago API: 0017) |
| [0016](0016-background-jobs.md) | Background jobs with @adonisjs/queue | Accepted |
| [0017](0017-mercado-pago-orders-api.md) | Mercado Pago payments on the Orders API | Accepted |
| [0018](0018-card-3d-secure.md) | 3-D Secure on card payments | Accepted |
| [0019](0019-csrf-and-csp-without-shield.md) | CSRF and CSP without @adonisjs/shield and @adonisjs/session | Accepted |
| [0020](0020-mercado-pago-point.md) | Card machines (Mercado Pago Point) charged from the POS | Accepted |
| [0021](0021-order-receipts.md) | Orders paid in more than one go (receipts) | Accepted |
| [0022](0022-card-fee-pass-through.md) | Card fee passed on to the customer (online checkout) | Accepted |
| [0023](0023-store-assistant.md) | Store assistant on the AI SDK, with each store's own model | Accepted |
| [0024](0024-store-partners.md) | Partners who sell the store's menu (role, orders, commission) | Accepted |
| [0025](0025-whatsapp-cloud.md) | WhatsApp Cloud API per store: order notices and phone-verified history | Accepted |
| [0026](0026-live-wait-and-stalled-orders.md) | Live wait time from the kitchen's pace, and stalled orders | Accepted |
| [0027](0027-pipo-feedback-and-usage.md) | Ratings of Pipo's answers, kept for review, and who uses Pipo | Accepted |
| [0028](0028-sign-in-security-alerts.md) | Security e-mails about sign-ins, with the country from a local GeoIP database | Accepted |
| [0029](0029-discounts.md) | Promotions, coupons and discounts by hand, priced by the API | Accepted |
| [0030](0030-whatsapp-attendant.md) | WhatsApp attendant: answers, orders in the chat and an AI on the store's number | Accepted |
| [0031](0031-point-batch-charges.md) | One card machine charge for several "pagar depois" orders, all or nothing | Accepted |

## Template

```md
# NNNN. Title

- Status: Proposed | Accepted | Superseded by NNNN
- Date: YYYY-MM-DD

## Context
## Decision
## Alternatives considered
## Consequences
```
