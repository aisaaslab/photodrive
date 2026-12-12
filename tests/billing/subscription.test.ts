import { describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { DAY_MS, INTERVAL_INFO, PLAN_INTERVALS, isPlanInterval, periodMs, stripeRecurring } from "@/lib/shared/billing-access";
import { billingSummary } from "@/lib/shared/billing-state";
import { dueReminder } from "@/lib/shared/reminders";
import { buildTiers, intervalDiscount, pricingView, visibleTiers, type PublicPlan } from "@/lib/shared/pricing";
import { PlanBody } from "@/lib/shared/schemas/plans";
import { planWarnings } from "@/lib/shared/plan-input";

// `server-only` only guards against client imports; the pure helpers below do not touch Stripe or Firebase.
const { grantedMsForInvoice, invoicePeriod, subscriptionRenews } = await import("@/lib/server/billing/subscription");

describe("billing periods an administrator can offer", () => {
  it("offers monthly, quarterly, every six months and yearly", () => {
    expect([...PLAN_INTERVALS]).toEqual(["monthly", "quarterly", "semiannual", "yearly"]);
    expect(isPlanInterval("quarterly")).toBe(true);
    expect(isPlanInterval("weekly")).toBe(false);
  });

  it("tells Stripe the right recurrence for each", () => {
    expect(stripeRecurring("monthly")).toEqual({ interval: "month", interval_count: 1 });
    expect(stripeRecurring("quarterly")).toEqual({ interval: "month", interval_count: 3 });
    expect(stripeRecurring("semiannual")).toEqual({ interval: "month", interval_count: 6 });
    expect(stripeRecurring("yearly")).toEqual({ interval: "year", interval_count: 1 });
  });

  it("knows how many days each period gives where no Stripe invoice is at hand (an administrator assigning a plan)", () => {
    expect(periodMs("monthly")).toBe(30 * DAY_MS);
    expect(periodMs("quarterly")).toBe(91 * DAY_MS);
    expect(periodMs("semiannual")).toBe(182 * DAY_MS);
    expect(periodMs("yearly")).toBe(365 * DAY_MS);
    expect(periodMs(null)).toBe(365 * DAY_MS); // older payments with no recorded period were yearly
    expect(INTERVAL_INFO.quarterly.months).toBe(3);
  });
});

describe("a plan form accepts every billing period", () => {
  const base = { name: "Pro", price: "29", isPublic: true };
  it.each(PLAN_INTERVALS)("%s", (interval) => expect(PlanBody.parse({ ...base, interval }).interval).toBe(interval));
  it("and nothing else", () => expect(PlanBody.safeParse({ ...base, interval: "weekly" }).success).toBe(false));
});

describe("what an invoice paid for", () => {
  const T0 = Date.UTC(2026, 0, 31) / 1000;
  const line = (start: number, end: number, proration = false) =>
    ({ period: { start, end }, parent: { type: "subscription_item_details", subscription_item_details: { proration } } }) as unknown as Stripe.InvoiceLineItem;
  const invoice = (...lines: Stripe.InvoiceLineItem[]) => ({ lines: { data: lines } }) as unknown as Pick<Stripe.Invoice, "lines" | "period_start" | "period_end">;

  it("is the exact service period Stripe invoiced (a 28-day February month is 28 days, not 30)", () => {
    const feb = invoicePeriod(invoice(line(T0 + 31 * 86400, T0 + 59 * 86400)));
    expect(feb && (feb.endMs - feb.startMs) / DAY_MS).toBe(28);
    expect(grantedMsForInvoice(feb, "monthly")).toBe(28 * DAY_MS);
  });

  it("ignores prorations and takes the latest period when there are several lines", () => {
    const p = invoicePeriod(invoice(line(T0, T0 + 10 * 86400, true), line(T0, T0 + 30 * 86400), line(T0, T0 + 91 * 86400)));
    expect(p && (p.endMs - p.startMs) / DAY_MS).toBe(91);
  });

  it("falls back to the plan's length when Stripe gave no usable period, or an absurd one", () => {
    expect(invoicePeriod(invoice())).toBeNull();
    expect(grantedMsForInvoice(null, "quarterly")).toBe(91 * DAY_MS);
    expect(grantedMsForInvoice({ startMs: 0, endMs: 1000 }, "monthly")).toBe(30 * DAY_MS);
    expect(grantedMsForInvoice({ startMs: 0, endMs: 900 * DAY_MS }, "yearly")).toBe(365 * DAY_MS);
  });
});

describe("whether a subscription will charge again", () => {
  const sub = (o: Partial<Stripe.Subscription>) => ({ status: "active", cancel_at_period_end: false, cancel_at: null, ...o }) as Stripe.Subscription;
  it("renews while active, trialing or retrying a failed payment", () => {
    for (const status of ["active", "trialing", "past_due"] as const) expect(subscriptionRenews(sub({ status }))).toBe(true);
  });
  it("does not once renewal is switched off, scheduled to end, or the subscription has ended", () => {
    expect(subscriptionRenews(sub({ cancel_at_period_end: true }))).toBe(false);
    expect(subscriptionRenews(sub({ cancel_at: 1_900_000_000 }))).toBe(false);
    for (const status of ["canceled", "unpaid", "incomplete_expired", "paused"] as const) expect(subscriptionRenews(sub({ status }))).toBe(false);
  });
});

describe("reminders and the billing state for a renewing subscription", () => {
  const now = Date.UTC(2026, 5, 1);
  it("sends no 'your plan ends soon' mail to someone whose subscription renews by itself", () => {
    const soon = { subscriptionExpiresAt: now + 2 * DAY_MS };
    expect(dueReminder(soon, now)).toBe("expiring3");
    expect(dueReminder({ ...soon, autoRenew: true }, now)).toBeNull();
    expect(dueReminder({ ...soon, autoRenew: false }, now)).toBe("expiring3"); // renewal switched off: they should hear it
  });

  it("is 'active' (not 'expiring') in the last days of a renewing subscription, and 'expiring' once renewal is off", () => {
    const base = { expiresAt: now + 3 * DAY_MS, interval: "monthly", lapseEnforced: false, now };
    expect(billingSummary({ ...base, autoRenew: true }).state).toBe("active");
    expect(billingSummary({ ...base, autoRenew: false }).state).toBe("expiring");
  });

  it("does not call a renewing subscription lapsed in the hours before Stripe collects the renewal", () => {
    const base = { expiresAt: now - 3 * 3600_000, lapseEnforced: true, now };
    expect(billingSummary({ ...base, autoRenew: true }).state).toBe("active");
    expect(billingSummary({ ...base, autoRenew: false }).state).toBe("grace");
    expect(billingSummary({ ...base, expiresAt: now - 5 * DAY_MS, autoRenew: true }).state).not.toBe("active"); // a failed payment is not hidden for long
  });
});

describe("pricing with more than monthly and yearly", () => {
  const plan = (over: Partial<PublicPlan>): PublicPlan => ({ id: "p", name: "Pro", description: "", interval: "monthly", priceCents: 1000, currency: "usd", features: [], highlight: false, sortOrder: 0, ...over });
  const M = plan({ id: "m", interval: "monthly", priceCents: 1000 });
  const Q = plan({ id: "q", interval: "quarterly", priceCents: 2700 });
  const S = plan({ id: "s", interval: "semiannual", priceCents: 5000 });
  const Y = plan({ id: "y", interval: "yearly", priceCents: 9000 });

  it("pairs every period of one plan by name and offers a toggle with each of them, shortest first", () => {
    const v = pricingView([Y, M, S, Q]);
    expect(v.tiers).toHaveLength(1);
    expect(v.intervals).toEqual(["monthly", "quarterly", "semiannual", "yearly"]);
    expect(v.showToggle).toBe(true);
    expect(v.defaultMode).toBe("yearly");
  });

  it("shows each period's saving against paying monthly for every month it covers", () => {
    const v = pricingView([M, Q, S, Y]);
    expect(intervalDiscount(v, "monthly")).toBe(0);
    expect(intervalDiscount(v, "quarterly")).toBe(10); // 27 vs 30
    expect(intervalDiscount(v, "semiannual")).toBe(17); // 50 vs 60
    expect(intervalDiscount(v, "yearly")).toBe(25); // 90 vs 120
  });

  it("without a yearly plan the default is the longest period on offer", () => {
    expect(pricingView([M, Q]).defaultMode).toBe("quarterly");
    expect(pricingView([Q]).showToggle).toBe(false);
    expect(visibleTiers(pricingView([Q]), "monthly")[0].plan.id).toBe("q");
  });

  it("pairs differently named plans, one per period, as one offer", () => {
    const tiers = buildTiers([plan({ id: "a", name: "Monthly", interval: "monthly" }), plan({ id: "b", name: "Quarterly", interval: "quarterly" }), plan({ id: "c", name: "Annual", interval: "yearly" })]);
    expect(tiers).toHaveLength(1);
    expect(Object.keys(tiers[0].plans).sort()).toEqual(["monthly", "quarterly", "yearly"]);
  });

  it("the plan editor warns when two public plans share a name and period", () => {
    const warn = planWarnings(
      { name: "Pro", interval: "quarterly", currency: "usd", priceMinor: 2700, isPublic: true, active: true },
      [{ id: "o", name: "Pro", interval: "quarterly", currency: "usd", isPublic: true, active: true }],
    );
    expect(warn[0].text).toMatch(/already called “Pro” with quarterly billing/);
  });
});
