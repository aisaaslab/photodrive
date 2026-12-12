# Subscription billing (S12): how PhotoDrive charges now

*Added 2026-12-12 at the owner's request: "not a once-off payment; monthly, quarterly, yearly depending on how the admin wants it; no pay once and use forever". This replaces the one-time-payment model described elsewhere in `docs/upgrade/` (sprint files and decisions mention "one-time, no auto-renewal"; where they disagree, this file wins).*

## What changed, in one paragraph

A **plan** is now a Stripe **subscription**. The administrator creates plans in **Admin → Plans** and chooses the billing period: **monthly, quarterly (every 3 months), every 6 months, or yearly**, plus price and currency. A customer who picks a plan goes through Stripe Checkout (`mode: "subscription"`), is charged, and is charged again automatically at the end of every period until they switch renewal off on **Dashboard → Billing**. Access is never "forever": it is only ever extended by an invoice Stripe has actually been paid.

## How access is granted

| Event (Stripe) | What the app does | Code |
|---|---|---|
| `invoice.paid` (first payment **and** every renewal) | Adds the invoice's service period to `subscriptionExpiresAt` (stacking on any time left), records `payments/{invoiceId}`, links `stripeSubscriptionId`. | `fulfilInvoice` in `lib/server/billing/subscription.ts` |
| `checkout.session.completed` (mode `subscription`) | Same, through the session's first invoice; a 100%-off invoice grants its period like a paid one (source `free_code`); the card is charged from the next invoice. | `fulfilSubscriptionSession` |
| `customer.subscription.created/updated/deleted` | Mirrors `autoRenew` and `billingStatus` on the user. **Never shortens access.** | `syncSubscription` |
| `invoice.payment_failed` | Records it; e-mails the customer once if it was a renewal. Stripe retries by itself; access continues to the end of the paid period. | `onInvoiceFailed` in `events/dispatch.ts` |
| `charge.refunded`, `charge.dispute.*` | Unchanged (D5): a full refund removes **that payment's** period only. | `events/handlers.ts` |

Fulfilment is **idempotent**: the webhook, the success page (`/api/stripe/verify`) and the hourly reconciliation (`/api/cron/reconcile-payments`, which now also scans paid renewal invoices) can all run for the same invoice and exactly one grants the time.

Subscription events **always** use the recorded, idempotent webhook path, whatever `BILLING_FULFIL_V2` says. That flag now only decides how the *old one-time* sessions (already in flight when this shipped) are fulfilled.

## Customer experience

- **Subscribe page / landing pricing**: a toggle with every period the admin offers (a saving badge per period against paying monthly), wording "Billed every 3 months · cancel anytime". Six languages.
- **Billing page**: "Active · renews automatically", the next payment date, **Update payment method** (Stripe customer portal), **Switch off renewal** (confirm dialog; keeps access to the end of the paid period) and **Keep my subscription** (switch it back on before the period ends).
- One subscription at a time: checkout refuses a second while one is renewing (asked of Stripe, not our copy). To change plan, switch renewal off and subscribe to the other plan: the time already paid carries over.
- No renewal-reminder e-mails to people whose subscription renews by itself; people who switched renewal off still get them.

## Decisions taken (flag any you disagree with)

1. **Price lives on the subscription.** Plans use inline `price_data` (no Stripe Products/Prices to keep in sync). Editing a plan's price in Admin therefore changes it for **new** subscribers only; existing subscribers keep what they signed up at. Say so if you want existing subscribers moved.
2. **Access = what Stripe invoiced, stacked.** Each paid invoice adds exactly its period (31-day months and leap years are exact). A customer with legacy one-time time left keeps it; the subscription stacks on top.
3. **Failed renewal**: access continues to the paid period's end, then the existing grace/lapse rules (D3) apply while Stripe keeps retrying. The customer is told once and can fix the card in the portal.
4. **Free codes (100% off)** start a subscription too: the card is always collected, the free invoice grants its period, and the card is charged from the next invoice. The free length is the coupon's duration in Stripe (`once` = one billing period of the plan, e.g. one month on a monthly plan). The Promo codes rules page applies to old one-time purchases only.
5. **Price edits** are pushed to current subscribers of the plan (next invoice, no proration) by `applyPlanPrice`; if the currency or billing period was changed they are skipped. A *partial* discount code applies to the subscription as Stripe configures the coupon (`duration`: once / repeating / forever).
5. **Legacy one-time customers** are untouched: they keep their access until it ends, then subscribe like anyone else. They show "No subscription" in Admin → Users and get the old reminder e-mails.
6. **Admin "assign plan"** (comp) is still a one-off grant of one period, not a subscription.
7. Legal text: Terms §7 and the FAQ now say subscriptions renew automatically and can be cancelled with access kept to the end of the paid period. **Please have these reviewed** (and the native-speaker translations).

## Owner actions before this goes live (nothing here can be done from code)

1. **Stripe webhook**: add these events to the endpoint (in addition to the existing ones): `invoice.paid`, `invoice.payment_failed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`.
2. **Customer portal**: Stripe Dashboard → Settings → Billing → Customer portal → enable it once (payment-method update and invoice history; the app handles cancel/resume itself). Without it, "Update payment method" shows an error asking the customer to contact support.
3. **Payment methods**: Settings → Payment methods: only methods that support recurring payments appear for subscriptions (cards, SEPA Debit, …; not iDEAL one-offs).
4. **Firestore rules**: `firebase deploy --only firestore:rules` (three new locked user fields: `stripeSubscriptionId`, `autoRenew`, `billingStatus`).
5. **Run it in Stripe test mode first** (S1-11/S2-10 style): subscribe, then use a Stripe **test clock** to advance a month and confirm the renewal extends access, a failed renewal (card `4000 0000 0000 0341`) shows "Payment failed", and switching renewal off ends it at the period end.
6. Review plan prices/periods in Admin → Plans (existing plans keep working: they were monthly/yearly and become subscriptions at the next checkout).

## Where the code is

`lib/server/billing/subscription.ts` (core) · `app/api/stripe/checkout/route.ts` · `app/api/stripe/portal/route.ts` · `app/api/user/subscription/renewal/route.ts` · `lib/shared/billing-access.ts` (periods) · `lib/shared/pricing.ts` (landing tiers) · `components/admin/PlanEditorModal.tsx` · `app/dashboard/billing/page.tsx`. Tests: `tests/billing/subscription*.test.ts`, `subscription.emu.test.ts`, `checkout-v2.emu.test.ts`.
