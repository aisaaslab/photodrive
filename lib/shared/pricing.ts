import { INTERVAL_INFO, PLAN_INTERVALS, type PlanIntervalKey } from "@/lib/shared/billing-access";

/**
 * Pricing tiers for the landing page: pure helpers shared by server and client (S6-07). Moved from the old landing page so they can
 * be tested. A *tier* is the variants of one plan (monthly, quarterly, every six months, yearly), paired by (normalised) name.
 */
export type PublicPlan = {
  id: string;
  name: string;
  description: string;
  interval: PlanIntervalKey;
  priceCents: number; // minor units of `currency`, a misnomer kept for the stored field
  currency: string;
  features: string[];
  highlight: boolean;
  sortOrder: number;
};

export type PlanTier = {
  key: string;
  name: string;
  /** Whichever billing periods this plan is offered in. */
  plans: Partial<Record<PlanIntervalKey, PublicPlan>>;
  monthly: PublicPlan | null;
  yearly: PublicPlan | null;
  sortOrder: number;
};
export type BillingMode = PlanIntervalKey;

const toTier = (key: string, name: string, plans: Partial<Record<PlanIntervalKey, PublicPlan>>, sortOrder: number): PlanTier => ({
  key, name, plans, monthly: plans.monthly ?? null, yearly: plans.yearly ?? null, sortOrder,
});

/**
 * Pair the billing periods of a plan by name (or, when every plan is offered in one period only and no two share it, regardless of name),
 * ordered by sort order then name. A tier only appears in the periods it has a variant for.
 */
export function buildTiers(plans: PublicPlan[]): PlanTier[] {
  const map = new Map<string, PlanTier>();
  for (const p of plans) {
    const key = p.name.trim().toLowerCase();
    let tier = map.get(key);
    if (!tier) {
      tier = toTier(key, p.name.trim(), {}, p.sortOrder ?? 0);
      map.set(key, tier);
    }
    tier.plans[p.interval] = p;
    tier.monthly = tier.plans.monthly ?? null;
    tier.yearly = tier.plans.yearly ?? null;
    tier.sortOrder = Math.min(tier.sortOrder, p.sortOrder ?? 0);
  }
  const tiers = [...map.values()];
  // The admin often names the variants differently ("Monthly" / "Yearly", "Pro" / "Pro annual"). When the whole list is one plan per
  // billing period, with no period repeated, they are the prices of the same offer, so they pair and the longer ones can show a saving.
  const periods = tiers.map((t) => Object.keys(t.plans));
  if (tiers.length >= 2 && periods.every((k) => k.length === 1) && new Set(periods.flat()).size === tiers.length) {
    const merged: Partial<Record<PlanIntervalKey, PublicPlan>> = Object.assign({}, ...tiers.map((t) => t.plans));
    const first = [...tiers].sort((a, b) => a.sortOrder - b.sortOrder || PLAN_INTERVALS.indexOf(Object.keys(a.plans)[0] as PlanIntervalKey) - PLAN_INTERVALS.indexOf(Object.keys(b.plans)[0] as PlanIntervalKey))[0];
    return [toTier(first.key, first.name, merged, Math.min(...tiers.map((t) => t.sortOrder)))];
  }
  return tiers.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "en"));
}

/**
 * Whole-percent saving of a longer period's price against paying the monthly price for every month it covers (12 for a year, the default);
 * 0 when there is none. Both prices must be in one currency.
 */
export function discountPct(monthlyMinor: number, periodMinor: number, months = 12): number {
  if (monthlyMinor <= 0 || periodMinor <= 0 || months <= 1) return 0;
  const perMonth = periodMinor / months;
  if (perMonth >= monthlyMinor) return 0;
  return Math.round((1 - perMonth / monthlyMinor) * 100);
}

/** A tier's saving for one period (the yearly one by default), only when it and the monthly variant share a currency (otherwise a percentage would be meaningless). */
export function tierDiscount(tier: PlanTier, interval: PlanIntervalKey = "yearly"): number {
  const monthly = tier.plans.monthly;
  const other = tier.plans[interval];
  if (!monthly || !other || interval === "monthly" || monthly.currency.toLowerCase() !== other.currency.toLowerCase()) return 0;
  return discountPct(monthly.priceCents, other.priceCents, INTERVAL_INFO[interval].months);
}

export type PricingView = {
  tiers: PlanTier[];
  /** The billing periods at least one plan is offered in, shortest first. */
  intervals: PlanIntervalKey[];
  /** Whether to show the billing toggle: only when more than one period has a plan. */
  showToggle: boolean;
  /** The period shown first: yearly (the discounted one) when it exists, otherwise the longest on offer. */
  defaultMode: BillingMode;
  /** Largest saving among the tiers, and whether the savings differ (for "Save up to"). */
  maxDiscount: number;
  discountsDiffer: boolean;
};

export function pricingView(plans: PublicPlan[]): PricingView {
  const tiers = buildTiers(plans);
  const intervals = PLAN_INTERVALS.filter((iv) => tiers.some((t) => t.plans[iv]));
  const discounts = tiers.flatMap((t) => intervals.map((iv) => tierDiscount(t, iv))).filter((d) => d > 0);
  return {
    tiers,
    intervals,
    showToggle: intervals.length > 1,
    defaultMode: intervals.includes("yearly") ? "yearly" : (intervals[intervals.length - 1] ?? "monthly"),
    maxDiscount: discounts.length ? Math.max(...discounts) : 0,
    discountsDiffer: new Set(discounts).size > 1,
  };
}

/** The largest saving a period's toggle button can claim (0 for monthly or when no tier has one). */
export function intervalDiscount(view: PricingView, interval: PlanIntervalKey): number {
  return Math.max(0, ...view.tiers.map((t) => tierDiscount(t, interval)));
}

/** The tiers to show in a period, each with the plan to sell. With no toggle the period is whichever one exists. */
export function visibleTiers(view: PricingView, mode: BillingMode): { tier: PlanTier; plan: PublicPlan }[] {
  const effective: BillingMode = view.showToggle ? mode : view.defaultMode;
  return view.tiers.flatMap((tier) => {
    const plan = tier.plans[effective];
    return plan ? [{ tier, plan }] : [];
  });
}

/** Locale used to format plan prices on the landing page. English is US English (D19: the main market is the United States), so a USD
 *  plan reads "$99"; `LOCALES` in lib/i18n/languages.ts (dates) is en-US too. */
export const PRICE_LOCALE: Record<string, string> = { en: "en-US", el: "el-GR", nl: "nl-NL", de: "de-DE", es: "es-ES", it: "it-IT" };
