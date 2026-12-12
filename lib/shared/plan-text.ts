import type { PlanIntervalKey } from "@/lib/shared/billing-access";

/** The `plan` block of the dictionaries (the same keys in every language). */
export type PlanText = {
  monthly: string; quarterly: string; semiannual: string; yearly: string;
  perMonthly: string; perQuarterly: string; perSemiannual: string; perYearly: string;
  billedMonthly: string; billedQuarterly: string; billedSemiannual: string; billedYearly: string;
};

/** The words for one billing period: its name ("Quarterly"), the suffix after a price ("/ quarter") and the one-line billing note. */
export function intervalText(p: PlanText, interval: string | null | undefined): { label: string; per: string; billed: string } {
  switch (interval) {
    case "monthly": return { label: p.monthly, per: p.perMonthly, billed: p.billedMonthly };
    case "quarterly": return { label: p.quarterly, per: p.perQuarterly, billed: p.billedQuarterly };
    case "semiannual": return { label: p.semiannual, per: p.perSemiannual, billed: p.billedSemiannual };
    default: return { label: p.yearly, per: p.perYearly, billed: p.billedYearly };
  }
}

export type { PlanIntervalKey };
