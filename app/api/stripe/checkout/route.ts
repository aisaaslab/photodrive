import { route } from "@/lib/server/http";
import { requestLogger } from "@/lib/server/log";
import { appEnv } from "@/lib/server/billing/flags";
import { NextRequest, NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { requireUser } from "@/lib/server/auth";
import { ensureStripeCustomer } from "@/lib/server/billing/customer";
import { getStripe, StripeConfigError } from "@/lib/server/billing/stripe";
import { subscriptionRenews } from "@/lib/server/billing/subscription";
import { stripeRecurring } from "@/lib/shared/billing-access";
import { getPlanById } from "@/lib/plans";
import { usersCol } from "@/lib/server/repos/collections";
import { APP_NAME } from "@/lib/branding";

export const POST = route("stripe.checkout.post", async (req: NextRequest) => {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const decoded = auth.user;

  let stripe;
  try {
    stripe = getStripe();
  } catch (err) {
    if (!(err instanceof StripeConfigError)) throw err;
    requestLogger(req, "stripe.checkout").error(err.message);
    return NextResponse.json({ error: "Payments are not configured" }, { status: 500 });
  }

  // A plan is required: the old hard-coded "$99 annual" path was replaced by a seeded
  // default plan (see scripts/migrations/seed-default-plan.ts).
  let planId: string | null = null;
  try {
    const body = await req.json();
    if (typeof body?.planId === "string" && body.planId) planId = body.planId;
  } catch {
    // Missing / invalid body: handled below.
  }
  if (!planId) return NextResponse.json({ error: "planId is required" }, { status: 400 });

  const plan = await getPlanById(planId);
  if (!plan || !plan.active) {
    return NextResponse.json({ error: "Plan not found" }, { status: 400 });
  }

  const appUrl = process.env.APP_URL ?? new URL(req.url).origin;

  // One subscription at a time. A customer whose subscription is still renewing would otherwise be charged twice; they change plan by
  // turning renewal off and subscribing to the other plan (their paid time carries over: access is stacked, see fulfilInvoice).
  // Asked of Stripe, not read from our copy, so a missed webhook cannot lock a customer out or let a second subscription through.
  const existing = (await usersCol(getAdminDb()).doc(decoded.uid).get()).data()?.stripeSubscriptionId as string | undefined;
  if (existing) {
    try {
      const sub = await stripe.subscriptions.retrieve(existing);
      if (subscriptionRenews(sub)) {
        return NextResponse.json({ error: "You already have an active subscription. Manage it on your billing page.", code: "already_subscribed" }, { status: 409 });
      }
    } catch (err) {
      requestLogger(req, "stripe.checkout").warn("existing subscription lookup failed", { uid: decoded.uid, err: String(err) });
    }
  }

  // The idempotency key makes a double click return the same Checkout Session.
  const idempotencyKey = `checkout:${decoded.uid}:${plan.id}:${Math.floor(Date.now() / 60_000)}`;

  // One Stripe Customer per user (S4-05), so every invoice of the subscription is tied to the same customer. Best-effort: if Stripe's
  // customer API fails, Checkout creates the customer itself from the e-mail address rather than blocking the sign-up.
  let customerId: string | null = null;
  try {
    customerId = await ensureStripeCustomer(stripe, getAdminDb(), { uid: decoded.uid, email: decoded.email, name: decoded.name as string | undefined });
  } catch (err) {
    requestLogger(req, "stripe.checkout").warn("customer lookup failed; using e-mail only", { uid: decoded.uid, err: String(err) });
  }

  // Copied onto the subscription, so every renewal invoice can be traced to the user and the plan without looking anything up.
  const meta = { uid: decoded.uid, planId: plan.id, interval: plan.interval, env: appEnv() };

  const session = await stripe.checkout.sessions.create(
    {
      mode: "subscription",
      // With a Customer, Stripe takes the e-mail from it and the two parameters cannot be combined.
      ...(customerId ? { customer: customerId } : { customer_email: decoded.email ?? undefined }),
      line_items: [
        {
          price_data: {
            currency: plan.currency || "usd",
            // Shown on the Stripe checkout page, the receipts and every renewal invoice, so it names the plan the user picked.
            product_data: {
              name: `${APP_NAME} ${plan.name}`,
              ...(plan.description ? { description: plan.description } : {}),
            },
            unit_amount: plan.priceCents,
            // This is what makes it a subscription: Stripe charges again every period until it is cancelled. The price lives on the
            // subscription, an admin price change is pushed to existing subscriptions by `applyPlanPrice`.
            recurring: stripeRecurring(plan.interval),
          },
          quantity: 1,
        },
      ],
      client_reference_id: decoded.uid,
      metadata: meta,
      subscription_data: { metadata: meta },
      // Always collect a card, even when a 100%-off code makes the first invoice free: the code only covers the free period (for example
      // "first month free") and the subscription then renews and charges this card.
      payment_method_collection: "always",
      allow_promotion_codes: true,
      success_url: `${appUrl}/thank-you?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl}/subscribe`,
      // "auto" lets Stripe follow the customer's own browser language. Pinning a
      // locale here would show every customer a checkout page in that language.
      locale: "auto",
      // Payment methods are not pinned: Stripe shows the recurring-capable ones enabled in the dashboard (Settings > Payment methods)
      // that suit the customer's country and the plan's currency. Delayed methods finish later (invoice.paid).
    },
    { idempotencyKey },
  );

  return NextResponse.json({ url: session.url });
});
