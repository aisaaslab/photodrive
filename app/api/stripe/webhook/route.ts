import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { getStripe, getWebhookSecret, isSessionSettled, StripeConfigError } from "@/lib/server/billing/stripe";
import { activateSubscription, resolveUidForSession } from "@/lib/stripe/activate";
import { requestLogger } from "@/lib/server/log";
import { billingFulfilV2 } from "@/lib/server/billing/flags";
import { paymentsCol } from "@/lib/server/repos/collections";
import { handleStripeEvent } from "@/lib/server/billing/events/dispatch";

/**
 * Whether an event belongs to subscription billing. Refunds and disputes carry only a payment intent, so they count when that intent
 * paid a subscription invoice we recorded: refunding a renewal must take back its period whatever BILLING_FULFIL_V2 says.
 */
async function isSubscriptionEvent(event: Stripe.Event): Promise<boolean> {
  if (event.type.startsWith("invoice.") || event.type.startsWith("customer.subscription.")) return true;
  if (event.type.startsWith("checkout.session.")) return (event.data.object as Stripe.Checkout.Session).mode === "subscription";
  if (event.type === "charge.refunded" || event.type.startsWith("charge.dispute.")) {
    const pi = (event.data.object as { payment_intent?: string | { id: string } | null }).payment_intent;
    const id = typeof pi === "string" ? pi : pi?.id;
    if (!id) return false;
    const hit = await paymentsCol().where("paymentIntentId", "==", id).limit(1).get();
    return !hit.empty && typeof hit.docs[0].get("subscriptionId") === "string";
  }
  return false;
}

export async function POST(req: NextRequest) {
  const log = requestLogger(req, "stripe.webhook");
  const body = await req.text();
  const sig = req.headers.get("stripe-signature");

  if (!sig) {
    log.warn("rejected: request has no stripe-signature header");
    return NextResponse.json({ error: "No signature" }, { status: 400 });
  }

  let stripe, secret;
  try {
    stripe = getStripe();
    secret = getWebhookSecret();
  } catch (err) {
    if (!(err instanceof StripeConfigError)) throw err;
    // Misconfiguration, not a bad request: 500 so it is not mistaken for a forged call,
    // and so the cause is obvious in the logs.
    log.error(err.message);
    return NextResponse.json({ error: "Webhook not configured" }, { status: 500 });
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(body, sig, secret);
  } catch (err) {
    // Most common cause: the secret belongs to a different endpoint or mode
    // (test vs live, or a `stripe listen` secret). Log the Stripe message only —
    // never the secret or signature.
    log.warn("signature verification failed: check STRIPE_WEBHOOK_SECRET matches this endpoint's signing secret and mode", {
      err: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  log.info("received", { type: event.type, eventId: event.id, mode: event.livemode ? "live" : "test" });

  // New path: event log + dispatcher (lib/server/billing/events). Subscription billing always uses it, whatever BILLING_FULFIL_V2 says:
  // renewals, cancellations and failed payments need its idempotent, recorded handling, and the old path knows nothing of them.
  if (billingFulfilV2() || (await isSubscriptionEvent(event))) {
    const result = await handleStripeEvent(event, log);
    return NextResponse.json(result.body, { status: result.status });
  }

  const isCompleted =
    event.type === "checkout.session.completed" ||
    // Deferred-payment methods (e.g. some bank debits) succeed asynchronously:
    // the session starts "processing" and this event fires when funds clear.
    event.type === "checkout.session.async_payment_succeeded";

  if (isCompleted) {
    // Both event types carry a Checkout Session payload, but the union of all
    // event types can't be narrowed automatically — cast to the Session type.
    const session = event.data.object as Stripe.Checkout.Session;

    // Fall back to the session email when metadata.uid is missing so a paid
    // customer is never silently dropped (previously this logged + returned
    // 200, so Stripe would never retry and the user stayed unsubscribed).
    const uid = await resolveUidForSession(session);

    if (uid && isSessionSettled(session)) {
      try {
        await activateSubscription({
          uid,
          sessionId: session.id,
          amountTotal: session.amount_total ?? null,
          currency: session.currency ?? null,
          stripeCustomerId:
            typeof session.customer === "string" ? session.customer : null,
          planId: session.metadata?.planId ?? null,
          interval: (session.metadata?.interval as "monthly" | "yearly" | undefined) ?? null,
        });
      } catch (err) {
        // Return 500 so Stripe RETRIES — otherwise the customer paid but is never activated.
        log.error("activation write failed", { uid, sessionId: session.id, err });
        return NextResponse.json({ error: "Activation failed" }, { status: 500 });
      }
    } else {
      log.warn("completed session without uid or not paid", {
        uid,
        paymentStatus: session.payment_status,
        sessionId: session.id,
      });
    }
  }

  return NextResponse.json({ received: true });
}
