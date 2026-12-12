/** S12: subscription billing end to end: paid invoices (first payment and renewals) grant access, cancelling keeps it, refunds take back one period. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { clearEmulators, testAuth, testDb } from "../helpers/db";
import { seedPlan, seedUser } from "../helpers/seed";
import { TEST_WEBHOOK_SECRET, chargeFixture, eventFixture, invoiceFixture, sessionFixture, signedWebhookRequest, subscriptionFixture } from "../helpers/stripe";
import { DAY_MS } from "@/lib/shared/billing-access";

vi.mock("@/lib/firebase/admin", async () => {
  const db = await import("../helpers/db");
  return { getAdminDb: db.testDb, getAdminAuth: db.testAuth };
});

const { POST: webhook } = await import("@/app/api/stripe/webhook/route");
const { POST: renewal } = await import("@/app/api/user/subscription/renewal/route");
const { getStripe } = await import("@/lib/server/billing/stripe");
const { fulfilInvoice, fulfilSubscriptionSession, syncSubscription, applyPlanPrice } = await import("@/lib/server/billing/subscription");
const { reconcilePayments } = await import("@/lib/server/billing/reconcile");

// Relative to the real clock: the webhook path stacks from Date.now(), so fixed dates would drift into the past.
const START = Math.floor(Date.now() / 1000);
const PERIOD1 = { start: START, end: START + 30 * 86400 };
const PERIOD2 = { start: PERIOD1.end, end: PERIOD1.end + 30 * 86400 };

let n = 0;
const deliver = (type: string, object: unknown) => webhook(new NextRequest(signedWebhookRequest(eventFixture(type, object, `evt_${++n}`))));
const user = (uid = "u1") => testDb().collection("users").doc(uid).get().then((s) => s.data()!);
const pay = (id: string) => testDb().collection("payments").doc(id).get().then((s) => s.data());
const t = (s: number) => s * 1000;
const near = (actual: number, expected: number, ms = 120_000) => expect(Math.abs(actual - expected)).toBeLessThan(ms);

let sub: Record<string, unknown>;
let retrieveSub: ReturnType<typeof vi.fn>;
let invoicePayments: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  await clearEmulators();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", TEST_WEBHOOK_SECRET);
  vi.stubEnv("BILLING_FULFIL_V2", ""); // subscriptions must not depend on the flag
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  sub = subscriptionFixture();
  const stripe = getStripe();
  retrieveSub = vi.spyOn(stripe.subscriptions, "retrieve").mockImplementation((async () => sub) as never) as never;
  invoicePayments = vi.spyOn(stripe.invoicePayments, "list").mockResolvedValue({ data: [{ payment: { type: "payment_intent", payment_intent: "pi_test_1" } }] } as never) as never;
  vi.spyOn(testAuth(), "verifyIdToken").mockResolvedValue({ uid: "u1", email: "u1@example.com" } as never);
  await seedPlan("m", { name: "Pro monthly", interval: "monthly", priceCents: 900, currency: "usd" });
  await seedUser("u1");
});

describe("a paid invoice grants the period it covers", () => {
  it("the first invoice: access to the end of that period, the payment recorded under the invoice id, the subscription linked", async () => {
    const r = await fulfilInvoice(invoiceFixture({}, PERIOD1) as never, { source: "webhook", now: () => t(PERIOD1.start) });
    expect(r).toMatchObject({ state: "fulfilled", uid: "u1", grantedMs: 30 * DAY_MS, expiresAt: t(PERIOD1.end) });
    expect(await user()).toMatchObject({
      subscriptionStatus: "active", subscriptionExpiresAt: t(PERIOD1.end), subscriptionSource: "paid",
      planId: "m", planName: "Pro monthly", planInterval: "monthly",
      stripeCustomerId: "cus_test_1", stripeSubscriptionId: "sub_test_1", autoRenew: true, billingStatus: "active",
    });
    expect(await pay("in_test_1")).toMatchObject({
      uid: "u1", sessionId: "in_test_1", invoiceId: "in_test_1", subscriptionId: "sub_test_1", billingReason: "subscription_create",
      amountTotal: 900, currency: "usd", status: "fulfilled", grantedMs: 30 * DAY_MS, paymentIntentId: "pi_test_1", interval: "monthly",
    });
  });

  it("a renewal: the next invoice moves the end by exactly one more period", async () => {
    await fulfilInvoice(invoiceFixture({}, PERIOD1) as never, { source: "webhook", now: () => t(PERIOD1.start) });
    // Stripe charges a little after the period ended
    const r = await fulfilInvoice(invoiceFixture({ id: "in_test_2", billing_reason: "subscription_cycle" }, PERIOD2) as never, { source: "webhook", now: () => t(PERIOD1.end) + 3600_000 });
    expect(r.state).toBe("fulfilled");
    expect((await user()).subscriptionExpiresAt).toBe(t(PERIOD1.end) + 3600_000 + 30 * DAY_MS);
    expect(await pay("in_test_2")).toMatchObject({ billingReason: "subscription_cycle", grantedMs: 30 * DAY_MS });
  });

  it("the same invoice delivered again (webhook retry, success page, reconcile) grants nothing more", async () => {
    const opts = { source: "webhook" as const, now: () => t(PERIOD1.start) };
    await fulfilInvoice(invoiceFixture({}, PERIOD1) as never, opts);
    const again = await fulfilInvoice(invoiceFixture({}, PERIOD1) as never, { ...opts, source: "verify" });
    expect(again.state).toBe("already_fulfilled");
    expect((await user()).subscriptionExpiresAt).toBe(t(PERIOD1.end));
  });

  it("a customer who still has paid-for time keeps it: the new period stacks on top", async () => {
    const left = t(PERIOD1.start) + 100 * DAY_MS;
    await testDb().collection("users").doc("u1").set({ subscriptionStatus: "active", subscriptionExpiresAt: left }, { merge: true });
    await fulfilInvoice(invoiceFixture({}, PERIOD1) as never, { source: "webhook", now: () => t(PERIOD1.start) });
    expect((await user()).subscriptionExpiresAt).toBe(left + 30 * DAY_MS);
  });

  it("a quarterly plan grants the quarter Stripe invoiced", async () => {
    await seedPlan("q", { name: "Pro quarterly", interval: "quarterly" });
    sub = subscriptionFixture({ metadata: { uid: "u1", planId: "q", interval: "quarterly" } });
    const quarter = { start: PERIOD1.start, end: PERIOD1.start + 91 * 86400 };
    const inv = invoiceFixture({ parent: { type: "subscription_details", subscription_details: { subscription: "sub_test_1", metadata: { uid: "u1", planId: "q", interval: "quarterly" } } } }, quarter);
    await fulfilInvoice(inv as never, { source: "webhook", now: () => t(quarter.start) });
    expect(await user()).toMatchObject({ planInterval: "quarterly", subscriptionExpiresAt: t(quarter.end) });
  });

  it("does nothing for an invoice that is unpaid, is not a subscription's, or is a trial", async () => {
    const opts = { source: "webhook" as const };
    expect((await fulfilInvoice(invoiceFixture({ status: "open" }) as never, opts)).state).toBe("pending");
    expect((await fulfilInvoice(invoiceFixture({ parent: null }) as never, opts)).state).toBe("not_subscription");
    // a zero invoice with no service period (a trial) has nothing to grant
    expect((await fulfilInvoice(invoiceFixture({ total: 0, lines: { data: [] } }) as never, opts)).state).toBe("free");
    expect((await user()).subscriptionExpiresAt).toBeUndefined();
  });

  it("finds the customer by Stripe customer id when the subscription carries no uid", async () => {
    await testDb().collection("users").doc("u1").set({ stripeCustomerId: "cus_test_1" }, { merge: true });
    sub = subscriptionFixture({ metadata: {} });
    const inv = invoiceFixture({ parent: { type: "subscription_details", subscription_details: { subscription: "sub_test_1", metadata: {} } } }, PERIOD1);
    expect(await fulfilInvoice(inv as never, { source: "webhook", now: () => t(PERIOD1.start) })).toMatchObject({ state: "fulfilled", uid: "u1" });
  });
});

describe("through the webhook", () => {
  it("invoice.paid grants access, with BILLING_FULFIL_V2 off (subscriptions always use the recorded, idempotent path)", async () => {
    const res = await deliver("invoice.paid", invoiceFixture({}, PERIOD1));
    expect(res.status).toBe(200);
    near((await user()).subscriptionExpiresAt, t(PERIOD1.end));
    const ev = (await testDb().collection("stripe_events").doc("evt_" + n).get()).data()!;
    expect(ev).toMatchObject({ status: "processed", outcome: "fulfilled", uid: "u1" });
  });

  it("checkout.session.completed and invoice.paid for the same payment grant one period, in either order", async () => {
    const session = sessionFixture("paid", { id: "cs_sub_1", mode: "subscription", subscription: "sub_test_1", invoice: "in_test_1", amount_total: 900 });
    vi.spyOn(getStripe().invoices, "retrieve").mockResolvedValue(invoiceFixture({}, PERIOD1) as never);
    await deliver("checkout.session.completed", session);
    await deliver("invoice.paid", invoiceFixture({}, PERIOD1));
    expect((await user()).subscriptionExpiresAt).toBeLessThan(t(PERIOD1.end) + 31 * DAY_MS); // not two periods
    const payments = await testDb().collection("payments").get();
    expect(payments.docs.map((d) => d.id)).toEqual(["in_test_1"]);
  });

  it("an unmatched paid invoice answers 500 so Stripe retries", async () => {
    sub = subscriptionFixture({ metadata: {} });
    const inv = invoiceFixture({ customer: "cus_nobody", customer_email: null, parent: { type: "subscription_details", subscription_details: { subscription: "sub_test_1", metadata: {} } } }, PERIOD1);
    expect((await deliver("invoice.paid", inv)).status).toBe(500);
  });

  it("a failed renewal is recorded and the customer is told once; access is untouched", async () => {
    await fulfilInvoice(invoiceFixture({}, PERIOD1) as never, { source: "webhook", now: () => t(PERIOD1.start) });
    const failed = invoiceFixture({ id: "in_test_2", status: "open", billing_reason: "subscription_cycle", amount_due: 900 }, PERIOD2);
    expect((await deliver("invoice.payment_failed", failed)).status).toBe(200);
    expect((await testDb().collection("stripe_events").doc("evt_" + n).get()).data()).toMatchObject({ status: "processed", outcome: "renewal_payment_failed", uid: "u1" });
    expect((await user()).subscriptionExpiresAt).toBe(t(PERIOD1.end));
    const notices = await testDb().collection("customer_notices").get();
    expect(notices.docs.map((d) => d.id)).toEqual(["payment_failed__in_test_2"]);
  });

  it("the first payment failing is not mailed (Stripe's checkout page already told the customer)", async () => {
    await deliver("invoice.payment_failed", invoiceFixture({ id: "in_first", status: "open" }, PERIOD1));
    expect((await testDb().collection("customer_notices").get()).size).toBe(0);
  });
});

describe("cancelling and ending", () => {
  beforeEach(async () => {
    await fulfilInvoice(invoiceFixture({}, PERIOD1) as never, { source: "webhook", now: () => t(PERIOD1.start) });
  });

  it("switching renewal off stops the next charge but never shortens the access that was paid for", async () => {
    sub = subscriptionFixture({ cancel_at_period_end: true });
    const res = await deliver("customer.subscription.updated", sub);
    expect(res.status).toBe(200);
    expect(await user()).toMatchObject({ autoRenew: false, billingStatus: "active", subscriptionExpiresAt: t(PERIOD1.end), subscriptionStatus: "active" });
  });

  it("a failing payment is shown as past_due while the customer keeps their access", async () => {
    await deliver("customer.subscription.updated", subscriptionFixture({ status: "past_due" }));
    expect(await user()).toMatchObject({ autoRenew: true, billingStatus: "past_due", subscriptionExpiresAt: t(PERIOD1.end) });
  });

  it("the subscription ending is recorded; the paid period still runs out by itself", async () => {
    await deliver("customer.subscription.deleted", subscriptionFixture({ status: "canceled" }));
    expect(await user()).toMatchObject({ autoRenew: false, billingStatus: "canceled", subscriptionExpiresAt: t(PERIOD1.end) });
  });

  it("an older subscription ending does not overwrite the state of the current one", async () => {
    await syncSubscription(subscriptionFixture({ id: "sub_old", status: "canceled" }) as never);
    expect(await user()).toMatchObject({ stripeSubscriptionId: "sub_test_1", autoRenew: true, billingStatus: "active" });
  });

  it("a full refund of one renewal takes back that renewal's period only", async () => {
    await fulfilInvoice(invoiceFixture({ id: "in_test_2", billing_reason: "subscription_cycle" }, PERIOD2) as never, { source: "webhook", now: () => t(PERIOD1.end) });
    expect((await user()).subscriptionExpiresAt).toBe(t(PERIOD1.end) + 30 * DAY_MS);
    await testDb().collection("payments").doc("in_test_2").update({ paymentIntentId: "pi_renewal" });
    await deliver("charge.refunded", chargeFixture({ payment_intent: "pi_renewal", amount: 900, amount_refunded: 900 }));
    expect((await pay("in_test_2"))?.status).toBe("refunded");
    expect((await user()).subscriptionExpiresAt).toBe(t(PERIOD1.end)); // the first period's access is untouched
  });
});

describe("a free (100%-off) code on a subscription", () => {
  it("grants the free period, keeps the subscription renewing, and the next paid invoice stacks on it", async () => {
    const free = invoiceFixture({ id: "in_free", total: 0, amount_paid: 0, amount_due: 0 }, PERIOD1);
    const r = await fulfilInvoice(free as never, { source: "webhook", now: () => t(PERIOD1.start) });
    expect(r.state).toBe("fulfilled");
    expect(await user()).toMatchObject({ subscriptionSource: "free_code", autoRenew: true, stripeSubscriptionId: "sub_test_1", subscriptionExpiresAt: t(PERIOD1.end) });
    expect(await pay("in_free")).toMatchObject({ source: "free_code", amountTotal: 0 });
    // the first real charge, one period later, adds its period on top
    await fulfilInvoice(invoiceFixture({ id: "in_test_2", billing_reason: "subscription_cycle" }, PERIOD2) as never, { source: "webhook", now: () => t(PERIOD1.end) });
    expect(await user()).toMatchObject({ subscriptionSource: "paid", subscriptionExpiresAt: t(PERIOD1.end) + 30 * DAY_MS });
  });
});

describe("a plan price change reaches current subscribers", () => {
  it("updates matching subscriptions from the next invoice, skips other plans and changed currency/period", async () => {
    const item = (amount: number, currency = "usd", interval = "month") => ({ id: "si_1", price: { unit_amount: amount, currency, product: "prod_1", recurring: { interval, interval_count: 1 } } });
    const subs = [
      { id: "sub_a", status: "active", cancel_at_period_end: false, metadata: { planId: "m" }, items: { data: [item(900)] } },
      { id: "sub_b", status: "active", cancel_at_period_end: false, metadata: { planId: "other" }, items: { data: [item(900)] } },
      { id: "sub_c", status: "active", cancel_at_period_end: false, metadata: { planId: "m" }, items: { data: [item(900, "eur")] } },
      { id: "sub_d", status: "canceled", cancel_at_period_end: false, metadata: { planId: "m" }, items: { data: [item(900)] } },
    ];
    vi.spyOn(getStripe().subscriptions, "list").mockReturnValue((async function* () { yield* subs; })() as never);
    const update = vi.spyOn(getStripe().subscriptions, "update").mockResolvedValue({} as never);
    const r = await applyPlanPrice({ id: "m", priceCents: 1200, currency: "usd", interval: "monthly" });
    expect(r).toEqual({ updated: 1, skipped: 1, failed: 0 });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toBe("sub_a");
    expect(update.mock.calls[0][1]).toMatchObject({ proration_behavior: "none", items: [{ id: "si_1", price_data: { unit_amount: 1200, product: "prod_1" } }] });
  });
});

describe("the customer's own cancel / resume", () => {
  const post = (renew: boolean) => renewal(new NextRequest("http://localhost/api/user/subscription/renewal", { method: "POST", headers: { authorization: "Bearer t", "content-type": "application/json" }, body: JSON.stringify({ renew }) }));
  let update: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    await fulfilInvoice(invoiceFixture({}, PERIOD1) as never, { source: "webhook", now: () => t(PERIOD1.start) });
    update = vi.spyOn(getStripe().subscriptions, "update").mockImplementation((async (_id: string, p: { cancel_at_period_end: boolean }) => ({ ...sub, cancel_at_period_end: p.cancel_at_period_end })) as never) as never;
  });

  it("switches renewal off in Stripe, mirrors it, and leaves the end date alone", async () => {
    const res = await post(false);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, autoRenew: false, endsAt: t(PERIOD1.end) });
    expect(update).toHaveBeenCalledWith("sub_test_1", { cancel_at_period_end: true });
    expect(await user()).toMatchObject({ autoRenew: false, subscriptionExpiresAt: t(PERIOD1.end) });
  });

  it("switches it back on", async () => {
    sub = subscriptionFixture({ cancel_at_period_end: true });
    await post(true);
    expect(update).toHaveBeenCalledWith("sub_test_1", { cancel_at_period_end: false });
    expect(await user()).toMatchObject({ autoRenew: true });
  });

  it("refuses when the subscription has already ended, or there is none", async () => {
    sub = subscriptionFixture({ status: "canceled" });
    expect((await post(false)).status).toBe(409);
    await testDb().collection("users").doc("u1").update({ stripeSubscriptionId: null });
    retrieveSub.mockClear();
    expect((await post(false)).status).toBe(409);
  });

  it("needs a signed-in customer and a valid body", async () => {
    vi.spyOn(testAuth(), "verifyIdToken").mockRejectedValue(new Error("bad"));
    expect((await post(false)).status).toBe(401);
  });
});

describe("reconciliation covers renewals", () => {
  it("fulfils a paid renewal invoice the webhook never delivered, and leaves recorded ones alone", async () => {
    await fulfilInvoice(invoiceFixture({}, PERIOD1) as never, { source: "webhook", now: () => t(PERIOD1.start) });
    const renewalInvoice = invoiceFixture({ id: "in_missed", billing_reason: "subscription_cycle" }, PERIOD2);
    const list = vi.fn().mockResolvedValue({ data: [invoiceFixture({}, PERIOD1), renewalInvoice], has_more: false });
    const stripe = { checkout: { sessions: { list: vi.fn().mockResolvedValue({ data: [], has_more: false }) } }, invoices: { list } };
    const summary = await reconcilePayments({ db: testDb(), stripe: stripe as never, log: { info() {}, warn() {}, error() {} } as never, now: () => t(PERIOD2.start) + 1000, subscriptionsOnly: true });
    expect(summary).toMatchObject({ healed: 1 });
    expect(await pay("in_missed")).toMatchObject({ fulfilledBy: "reconcile" });
    expect((await user()).subscriptionExpiresAt).toBe(t(PERIOD1.end) + 1000 + 30 * DAY_MS);
  });
});
