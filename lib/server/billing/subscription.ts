import "server-only";
import type Stripe from "stripe";
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { getAdminAuth, getAdminDb } from "@/lib/firebase/admin";
import { getStripe, isSessionSettled } from "@/lib/server/billing/stripe";
import { fulfilCheckoutSession } from "@/lib/server/billing/fulfil";
import { computeExpiry, isPlanInterval, periodMs, stripeRecurring } from "@/lib/shared/billing-access";
import type { FulfilSource, PaymentDoc, PlanInterval } from "@/lib/firestore/types";
import { paymentsCol, plansCol, usersCol } from "@/lib/server/repos/collections";

/**
 * Subscription billing (S12). A customer subscribes through Stripe Checkout (`mode: "subscription"`); Stripe then charges them every
 * period (month, quarter, six months or year, as the plan says) until they cancel. Access follows the money, one invoice at a time:
 *
 *  - every PAID invoice of a subscription adds that invoice's service period to the customer's `subscriptionExpiresAt`
 *    (`fulfilInvoice`), keyed by the invoice id so a webhook retry, the success page and the reconciliation job can all call it and
 *    exactly one of them grants the time;
 *  - the subscription's own state (will it renew? is a payment failing? has it ended?) is mirrored on the user by `syncSubscription`,
 *    so the app can say "renews on ..." or "ends on ..." without asking Stripe on every page view;
 *  - nothing ever shortens paid-for access when a subscription is cancelled: the customer keeps what they paid for until the period ends.
 */

const idOf = (v: string | { id: string } | null | undefined): string | null => (typeof v === "string" ? v : (v?.id ?? null));

/** Stripe statuses in which Stripe will (still) try to charge the customer again at the end of the period. */
const RENEWING = new Set<string>(["active", "trialing", "past_due"]);
export const subscriptionRenews = (sub: Pick<Stripe.Subscription, "status" | "cancel_at_period_end" | "cancel_at">): boolean =>
  RENEWING.has(sub.status) && !sub.cancel_at_period_end && !sub.cancel_at;

export type InvoiceResult =
  /** Not an invoice of a subscription (for example the receipt of an old one-time purchase): nothing to do. */
  | { state: "not_subscription"; invoiceId: string }
  /** Money not collected (yet): open, draft, void or uncollectible. No access change. */
  | { state: "pending"; invoiceId: string }
  /** A zero-total invoice with no service period (a trial): nothing to grant. A 100%-off invoice WITH a period is granted like a paid one. */
  | { state: "free"; invoiceId: string }
  | { state: "fulfilled"; invoiceId: string; uid: string; grantedMs: number; expiresAt: number }
  | { state: "already_fulfilled"; invoiceId: string; uid: string; expiresAt: number | null };

/** A paid invoice whose customer could not be identified. */
export class UnmatchedInvoice extends Error {
  constructor(public readonly invoiceId: string) {
    super(`Paid invoice ${invoiceId} could not be matched to a user`);
    this.name = "UnmatchedInvoice";
  }
}

const subscriptionIdOf = (inv: Stripe.Invoice): string | null => idOf(inv.parent?.subscription_details?.subscription);

async function resolveUid(inv: Stripe.Invoice, sub: Stripe.Subscription | null): Promise<string | null> {
  const direct = sub?.metadata?.uid || inv.parent?.subscription_details?.metadata?.uid;
  if (direct) return direct;
  const subId = subscriptionIdOf(inv);
  if (subId) {
    const bySub = await usersCol().where("stripeSubscriptionId", "==", subId).limit(2).get();
    if (bySub.size === 1) return bySub.docs[0].id;
  }
  const customerId = idOf(inv.customer);
  if (customerId) {
    const byCustomer = await usersCol().where("stripeCustomerId", "==", customerId).limit(2).get();
    if (byCustomer.size === 1) return byCustomer.docs[0].id;
  }
  if (!inv.customer_email) return null;
  try {
    return (await getAdminAuth().getUserByEmail(inv.customer_email)).uid;
  } catch {
    return null;
  }
}

/** The service period the invoice paid for: the latest subscription line, in ms. `null` when Stripe gave no usable period. */
export function invoicePeriod(inv: Pick<Stripe.Invoice, "lines" | "period_start" | "period_end">): { startMs: number; endMs: number } | null {
  let best: { start: number; end: number } | null = null;
  for (const line of inv.lines?.data ?? []) {
    const isProration = line.parent?.subscription_item_details?.proration === true;
    if (isProration || !line.period || !(line.period.end > line.period.start)) continue;
    if (!best || line.period.end > best.end) best = { start: line.period.start, end: line.period.end };
  }
  return best ? { startMs: best.start * 1000, endMs: best.end * 1000 } : null;
}

/** How much access one invoice grants. The invoiced period is exact (31-day months, leap years); a missing or absurd one falls back to the plan's length. */
export function grantedMsForInvoice(period: { startMs: number; endMs: number } | null, interval: string | null | undefined): number {
  const fallback = periodMs(interval);
  if (!period) return fallback;
  const ms = period.endMs - period.startMs;
  return ms >= 6 * 24 * 3600_000 && ms <= 400 * 24 * 3600_000 ? ms : fallback;
}

async function paymentIntentOf(stripe: Stripe, invoiceId: string): Promise<string | null> {
  try {
    const list = await stripe.invoicePayments.list({ invoice: invoiceId, limit: 1 });
    return idOf(list.data[0]?.payment?.payment_intent as string | { id: string } | undefined);
  } catch {
    return null; // refunds on this invoice would then need review by hand; the payment itself is still recorded
  }
}

/**
 * The single place that turns a paid subscription invoice into access time (see the module comment). Idempotent and safe to race.
 * @throws UnmatchedInvoice when the invoice is paid but no user can be found.
 */
export async function fulfilInvoice(
  invoiceOrId: Stripe.Invoice | string,
  { source, now = Date.now, uid: forcedUid }: { source: FulfilSource; now?: () => number; uid?: string },
): Promise<InvoiceResult> {
  const stripe = getStripe();
  const invoice = typeof invoiceOrId === "string" ? await stripe.invoices.retrieve(invoiceOrId) : invoiceOrId;
  const invoiceId = invoice.id as string;

  const subId = subscriptionIdOf(invoice);
  if (!subId) return { state: "not_subscription", invoiceId };
  if (invoice.status !== "paid") return { state: "pending", invoiceId };
  const free = (invoice.total ?? 0) === 0;
  // A 100%-off code (e.g. "first month free") makes the invoice free but still covers a period, which is granted; the card on file is
  // charged from the next invoice. Without a period (a trial) there is nothing to grant yet.
  if (free && !invoicePeriod(invoice)) return { state: "free", invoiceId };

  const sub = await stripe.subscriptions.retrieve(subId);
  const uid = forcedUid ?? (await resolveUid(invoice, sub));
  if (!uid) throw new UnmatchedInvoice(invoiceId);

  const db = getAdminDb();
  const planId = sub.metadata?.planId || invoice.parent?.subscription_details?.metadata?.planId || null;
  const metaInterval = sub.metadata?.interval || invoice.parent?.subscription_details?.metadata?.interval;
  const interval: PlanInterval | null = isPlanInterval(metaInterval) ? metaInterval : null;
  const period = invoicePeriod(invoice);
  const grantedMs = grantedMsForInvoice(period, interval);
  const paymentIntentId = await paymentIntentOf(stripe, invoiceId);
  const customerId = idOf(invoice.customer);

  let planName: string | null = null;
  if (planId) {
    try {
      planName = ((await plansCol(db).doc(planId).get()).data()?.name as string | undefined) ?? null;
    } catch {
      planName = null;
    }
  }

  const paymentRef = paymentsCol(db).doc(invoiceId);
  const userRef = usersCol(db).doc(uid);

  return db.runTransaction(async (tx): Promise<InvoiceResult> => {
    const [paymentSnap, userSnap] = await Promise.all([tx.get(paymentRef), tx.get(userRef)]);
    const currentExpiresAt = (userSnap.data()?.subscriptionExpiresAt as number | undefined) ?? null;

    if (paymentSnap.exists) {
      const prior = paymentSnap.data() as Partial<PaymentDoc>;
      return { state: "already_fulfilled", invoiceId, uid: prior.uid ?? uid, expiresAt: prior.expiresAtAfter ?? currentExpiresAt };
    }

    const at = now();
    const expiresAt = computeExpiry({ now: at, currentExpiresAt, grantedMs });

    tx.set(
      userRef,
      {
        subscriptionStatus: "active",
        subscriptionExpiresAt: expiresAt,
        subscriptionSource: free ? "free_code" : "paid",
        promoCode: FieldValue.delete(),
        ...(planId ? { planId, planInterval: interval ?? "yearly", ...(planName ? { planName } : {}) } : {}),
        ...(customerId ? { stripeCustomerId: customerId } : {}),
        stripeSubscriptionId: sub.id,
        autoRenew: subscriptionRenews(sub),
        billingStatus: sub.status,
      },
      { merge: true },
    );

    const payment: PaymentDoc = {
      uid,
      sessionId: invoiceId,
      amountTotal: invoice.amount_paid ?? invoice.total ?? null,
      currency: invoice.currency ?? null,
      customerId,
      invoiceId,
      invoiceNumber: invoice.number ?? null,
      subscriptionId: sub.id,
      billingReason: invoice.billing_reason ?? null,
      planId,
      interval,
      source: free ? "free_code" : "paid",
      activatedAt: at,
      status: "fulfilled",
      grantedMs,
      expiresAtAfter: expiresAt,
      paymentIntentId,
      fulfilledBy: source,
      livemode: invoice.livemode ?? null,
    };
    tx.set(paymentRef, payment);

    return { state: "fulfilled", invoiceId, uid, grantedMs, expiresAt };
  });
}

/** Mirror a Stripe subscription's renewal state onto the user. Never changes how long access lasts. Returns the uid it updated, if any. */
export async function syncSubscription(sub: Stripe.Subscription, db: Firestore = getAdminDb()): Promise<string | null> {
  let uid: string | null = sub.metadata?.uid || null;
  if (!uid) {
    const bySub = await usersCol(db).where("stripeSubscriptionId", "==", sub.id).limit(2).get();
    uid = bySub.size === 1 ? bySub.docs[0].id : null;
  }
  if (!uid) return null;

  const ref = usersCol(db).doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const current = snap.data()?.stripeSubscriptionId as string | undefined;
    // An older subscription that ended while a newer one is current must not overwrite the newer one's state.
    if (current && current !== sub.id) return null;
    tx.set(ref, { stripeSubscriptionId: sub.id, autoRenew: subscriptionRenews(sub), billingStatus: sub.status }, { merge: true });
    return uid;
  });
}

export type SubscriptionSessionResult =
  | { state: "pending"; sessionId: string }
  | { state: "fulfilled" | "already_fulfilled"; sessionId: string; uid: string; expiresAt: number | null; grantedMs?: number };

/**
 * A completed subscription Checkout Session: grant the first period from its invoice (free or paid). Used by the webhook, the success page and the reconciliation job; safe to repeat.
 */
export async function fulfilSubscriptionSession(
  sessionOrId: Stripe.Checkout.Session | string,
  opts: { source: FulfilSource; now?: () => number; uid?: string },
): Promise<SubscriptionSessionResult> {
  const stripe = getStripe();
  const session = typeof sessionOrId === "string" ? await stripe.checkout.sessions.retrieve(sessionOrId) : sessionOrId;
  if (!isSessionSettled(session)) return { state: "pending", sessionId: session.id };

  const subId = idOf(session.subscription);
  let invoiceId = idOf(session.invoice as string | { id: string } | null | undefined);
  if (!invoiceId && subId) invoiceId = idOf((await stripe.subscriptions.retrieve(subId)).latest_invoice as string | { id: string } | null);
  if (!invoiceId) return { state: "pending", sessionId: session.id };

  const r = await fulfilInvoice(invoiceId, opts);
  if (r.state === "fulfilled" || r.state === "already_fulfilled") {
    return { state: r.state, sessionId: session.id, uid: r.uid, expiresAt: r.expiresAt, ...(r.state === "fulfilled" ? { grantedMs: r.grantedMs } : {}) };
  }
  return { state: "pending", sessionId: session.id };
}

/** Turn renewal off (the customer keeps access until the period they paid for ends) or back on. Returns the subscription's new state. */
export async function setRenewal(uid: string, renew: boolean): Promise<{ ok: true; autoRenew: boolean; endsAt: number | null } | { ok: false; reason: "no_subscription" | "ended" }> {
  const db = getAdminDb();
  const snap = await usersCol(db).doc(uid).get();
  const subId = snap.data()?.stripeSubscriptionId as string | undefined;
  if (!subId) return { ok: false, reason: "no_subscription" };

  const stripe = getStripe();
  const current = await stripe.subscriptions.retrieve(subId);
  if (!RENEWING.has(current.status)) return { ok: false, reason: "ended" };
  const updated = current.cancel_at_period_end === !renew && !current.cancel_at
    ? current
    : await stripe.subscriptions.update(subId, { cancel_at_period_end: !renew });
  await syncSubscription(updated, db);
  return { ok: true, autoRenew: subscriptionRenews(updated), endsAt: (snap.data()?.subscriptionExpiresAt as number | undefined) ?? null };
}

export type PriceSync = { updated: number; skipped: number; failed: number };

/**
 * Push a plan's new price to everyone already subscribed to it. The new amount applies from each subscriber's NEXT invoice (no proration
 * and no charge now). A plan whose currency or billing period changed is not pushed: Stripe cannot move a running subscription to another
 * currency, and a period change would reset its billing date, so those subscribers keep what they signed up for (counted as skipped).
 */
export async function applyPlanPrice(plan: { id: string; priceCents: number; currency: string; interval: PlanInterval }): Promise<PriceSync> {
  const stripe = getStripe();
  const out: PriceSync = { updated: 0, skipped: 0, failed: 0 };
  const want = stripeRecurring(plan.interval);
  const currency = (plan.currency || "usd").toLowerCase();
  for await (const sub of stripe.subscriptions.list({ status: "all", limit: 100 })) {
    if (sub.metadata?.planId !== plan.id) continue;
    if (!["active", "trialing", "past_due"].includes(sub.status) || sub.cancel_at_period_end) continue;
    const item = sub.items.data[0];
    const price = item?.price;
    if (!item || !price || sub.items.data.length !== 1) { out.skipped++; continue; }
    if (price.unit_amount === plan.priceCents) continue;
    if (price.currency !== currency || price.recurring?.interval !== want.interval || price.recurring?.interval_count !== want.interval_count) {
      out.skipped++;
      continue;
    }
    try {
      await stripe.subscriptions.update(sub.id, {
        proration_behavior: "none",
        items: [{ id: item.id, price_data: { currency, product: idOf(price.product) as string, unit_amount: plan.priceCents, recurring: want } }],
      });
      out.updated++;
    } catch {
      out.failed++;
    }
  }
  return out;
}
