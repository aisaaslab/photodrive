import "server-only";
import type Stripe from "stripe";
import { getAdminDb } from "@/lib/firebase/admin";
import { claimEvent, markAlerted, markEvent } from "@/lib/server/repos/stripeEvents";
import { notifyAdmin } from "@/lib/server/notify/admin";
import { sendCustomerNotice } from "@/lib/server/notify/customer";
import { fulfilCheckoutSession, UnmatchedPayment } from "@/lib/server/billing/fulfil";
import { getStripe } from "@/lib/server/billing/stripe";
import { fulfilInvoice, fulfilSubscriptionSession, syncSubscription, UnmatchedInvoice } from "@/lib/server/billing/subscription";
import { onChargeRefunded, onDisputeClosed, onDisputeCreated, onSessionNotPaid, type Outcome } from "./handlers";
import type { Logger } from "@/lib/server/log";

/** An unmatched payment is retried by Stripe (we answer 500) for this long, then flagged for review. */
export const UNMATCHED_RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;

export type DispatchResult = { status: number; body: Record<string, unknown> };

const ok: DispatchResult = { status: 200, body: { received: true } };

/**
 * New-path webhook processing (BILLING_FULFIL_V2): record the event, skip it if already handled,
 * dispatch it, record the outcome. Handler errors answer 500 so Stripe retries; the claim logic
 * lets that retry through.
 */
export async function handleStripeEvent(
  event: Stripe.Event,
  log: Logger,
  now: () => number = Date.now,
): Promise<DispatchResult> {
  const db = getAdminDb();

  const claim = await claimEvent(db, event, now());
  if (!claim.claimed) {
    if (claim.reason === "in_flight") {
      log.warn("event is being processed by another delivery, asking Stripe to retry", { eventId: event.id });
      return { status: 409, body: { error: "Event in flight" } };
    }
    log.info("duplicate event ignored", { eventId: event.id, status: claim.status });
    return ok;
  }

  try {
    switch (event.type) {
      case "checkout.session.completed":
      // Deferred-payment methods succeed asynchronously: the session starts "processing" and this
      // event fires when funds clear.
      case "checkout.session.async_payment_succeeded":
        return await onCheckoutSettled(event, log, now);
      // Subscription billing: every paid invoice (the first and each renewal) adds one period of access; the subscription events keep
      // "renews on / ends on" current; a failed renewal is told to the customer (Stripe keeps retrying on its own schedule).
      case "invoice.paid":
        return await onInvoicePaid(event, log, now);
      case "invoice.payment_failed":
        return await record(event, onInvoiceFailed(event), log, now);
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
        return await record(event, await onSubscriptionChanged(event), log, now);
      case "charge.refunded":
        return await record(event, await onChargeRefunded(event, { db, stripe: getStripe(), now: now() }), log, now);
      case "charge.dispute.created":
        return await record(event, await onDisputeCreated(event, { db, stripe: getStripe(), now: now() }), log, now);
      case "charge.dispute.closed":
        return await record(event, await onDisputeClosed(event, { db, stripe: getStripe(), now: now() }), log, now);
      case "checkout.session.async_payment_failed":
      case "checkout.session.expired":
        return await record(event, onSessionNotPaid(event), log, now);
      default:
        await markEvent(db, event.id, "ignored", {}, now());
        return ok;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("event handler failed", { eventId: event.id, type: event.type, err });
    await markEvent(db, event.id, "failed", { error: message }, now()).catch(() => {});
    return { status: 500, body: { error: "Event handling failed" } };
  }
}

/** Store a handler's decision on the event; payments that need a human are logged loudly. */
async function record(event: Stripe.Event, o: Outcome, log: Logger, now: () => number): Promise<DispatchResult> {
  if (o.status === "needs_review") {
    log.error("event needs manual review", { eventId: event.id, type: event.type, outcome: o.outcome, sessionId: o.sessionId });
  } else {
    log.info("event handled", { eventId: event.id, type: event.type, outcome: o.outcome });
  }
  await markEvent(getAdminDb(), event.id, o.status, { sessionId: o.sessionId, uid: o.uid, outcome: o.outcome, error: o.error }, now());
  if (o.status === "needs_review") await alertOps(event, o, log, now);
  // Tell the customer what happened to their access (S2-14). Never throws and never changes the response.
  if (o.notice && o.uid) await sendCustomerNotice(getAdminDb(), { ...o.notice, uid: o.uid }, log, now());
  return ok;
}

/**
 * D17: tell the operator, once, that something needs a human. Runs only when an event reaches
 * `needs_review` (a duplicate delivery is skipped before any handler, so it cannot alert again).
 * Never throws and never affects the response.
 */
async function alertOps(event: Stripe.Event, o: Outcome, log: Logger, now: () => number): Promise<void> {
  try {
    const link = `https://dashboard.stripe.com/${event.livemode ? "" : "test/"}events/${event.id}`;
    const result = await notifyAdmin(
      {
        subject: `Payment needs review: ${o.outcome}`,
        lines: [
          `Event: ${event.type} (${event.id}, ${event.livemode ? "live" : "test"} mode)`,
          `Outcome: ${o.outcome}`,
          ...(o.sessionId ? [`Checkout session: ${o.sessionId}`] : []),
          ...(o.uid ? [`User id: ${o.uid}`] : []),
          ...(o.error ? [`Detail: ${o.error}`] : []),
          "Open Admin > Users to see the payment, or the Stripe event below.",
        ],
        link,
      },
      log,
    );
    if (result === "sent") await markAlerted(getAdminDb(), event.id, now());
  } catch (err) {
    log.error("operator alert failed", { eventId: event.id, err });
  }
}

async function onCheckoutSettled(event: Stripe.Event, log: Logger, now: () => number): Promise<DispatchResult> {
  const session = event.data.object as Stripe.Checkout.Session;
  const subscription = session.mode === "subscription";
  return settle(event, log, now, session.id, async () => {
    const result = subscription
      ? await fulfilSubscriptionSession(session, { source: "webhook", now })
      : await fulfilCheckoutSession(session, { source: "webhook", now });
    return { state: result.state, uid: "uid" in result ? result.uid : null };
  });
}

/** `invoice.paid`: a subscription invoice was paid, so the customer's access is extended by the period it covers. */
async function onInvoicePaid(event: Stripe.Event, log: Logger, now: () => number): Promise<DispatchResult> {
  const invoice = event.data.object as Stripe.Invoice;
  return settle(event, log, now, invoice.id as string, async () => {
    const result = await fulfilInvoice(invoice, { source: "webhook", now });
    return { state: result.state, uid: "uid" in result ? result.uid : null };
  });
}

/**
 * Runs one fulfilment for a settled payment and records it. An unmatched payment answers 500 so Stripe retries for a day (the user may
 * still be created), then is flagged for a person.
 */
async function settle(
  event: Stripe.Event,
  log: Logger,
  now: () => number,
  refId: string,
  run: () => Promise<{ state: string; uid: string | null }>,
): Promise<DispatchResult> {
  const db = getAdminDb();
  try {
    const result = await run();
    log.info("fulfilment", { refId, state: result.state });
    await markEvent(db, event.id, "processed", { sessionId: refId, uid: result.uid, outcome: result.state }, now());
    return ok;
  } catch (err) {
    if (!(err instanceof UnmatchedPayment) && !(err instanceof UnmatchedInvoice)) throw err;
    const ageMs = now() - event.created * 1000;
    if (ageMs < UNMATCHED_RETRY_WINDOW_MS) {
      // 500 so Stripe retries: the user may still be created or e-mail-matched.
      log.error("settled payment could not be matched to a user, will be retried", { refId, eventId: event.id });
      await markEvent(db, event.id, "failed", { sessionId: refId, error: "unmatched payment" }, now());
      return { status: 500, body: { error: "Unmatched payment" } };
    }
    log.error("settled payment still unmatched after retry window, needs manual review", { refId, eventId: event.id });
    return record(event, { status: "needs_review", outcome: "unmatched_payment", sessionId: refId, error: "no user could be matched after 24 h" }, log, now);
  }
}

/**
 * A renewal payment failed. Stripe retries it on its own schedule and the customer keeps their access until the paid period ends, so
 * nothing changes here except telling them once (the first payment failing is shown on Stripe's own checkout page, so it is not mailed).
 */
function onInvoiceFailed(event: Stripe.Event): Outcome {
  const invoice = event.data.object as Stripe.Invoice;
  const uid = invoice.parent?.subscription_details?.metadata?.uid ?? null;
  const renewal = invoice.billing_reason === "subscription_cycle";
  return {
    status: "processed",
    outcome: "renewal_payment_failed",
    sessionId: invoice.id,
    uid,
    ...(renewal && uid ? { notice: { kind: "payment_failed" as const, refId: invoice.id as string, amountMinor: invoice.amount_due, currency: invoice.currency } } : {}),
  };
}

/** The subscription was created, changed (cancelled or resumed, a payment failing) or ended: mirror it on the user. */
async function onSubscriptionChanged(event: Stripe.Event): Promise<Outcome> {
  const sub = event.data.object as Stripe.Subscription;
  const uid = await syncSubscription(sub);
  return { status: "processed", outcome: uid ? `subscription_${sub.status}` : "subscription_unmatched", uid, sessionId: sub.id };
}
