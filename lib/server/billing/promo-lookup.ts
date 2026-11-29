import "server-only";
import type Stripe from "stripe";
import { getStripe } from "@/lib/server/billing/stripe";

export type PromoLookup = { code: string | null; metaDays: unknown };
const NONE: PromoLookup = { code: null, metaDays: undefined };

type Meta = Record<string, string> | null | undefined;
type Discount = { promotion_code?: string | { code?: string; metadata?: Meta } | null; coupon?: unknown; source?: { coupon?: unknown } | null };

function couponOf(d: Discount | undefined): { name?: string | null; metadata?: Meta } | null {
  const c = d?.source?.coupon ?? d?.coupon;
  return c && typeof c === "object" ? (c as { name?: string | null; metadata?: Meta }) : null;
}

/**
 * The promotion code a checkout session used (e.g. "FREEYEAR"), plus an optional `access_days` metadata value set on the code or coupon in
 * Stripe. Never throws. It tries three ways, because Stripe's response differs by API version and by how the discount was applied:
 *  1. the discount with its promotion code expanded in the same request;
 *  2. the same request without the deep expansion, then the promotion code fetched by its id;
 *  3. the coupon's name, when the discount has a coupon but no promotion code.
 * Takes the Stripe client as a parameter so it can be tested.
 */
export async function promoFromSession(stripe: Stripe, sessionId: string): Promise<PromoLookup> {
  let discount: Discount | undefined;
  try {
    const s = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["total_details.breakdown.discounts.discount.promotion_code"] });
    discount = s.total_details?.breakdown?.discounts?.[0]?.discount as Discount | undefined;
  } catch {
    // the deep expansion is refused or the call failed: try without it below
  }
  if (!discount) {
    try {
      const s = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["total_details.breakdown"] });
      discount = s.total_details?.breakdown?.discounts?.[0]?.discount as Discount | undefined;
    } catch {
      return NONE;
    }
  }
  if (!discount) return NONE;

  const coupon = couponOf(discount);
  let promo = discount.promotion_code;
  if (typeof promo === "string") {
    try { promo = await stripe.promotionCodes.retrieve(promo); } catch { promo = null; }
  }
  if (promo && typeof promo === "object" && promo.code) {
    return { code: promo.code, metaDays: promo.metadata?.access_days ?? coupon?.metadata?.access_days };
  }
  if (coupon) return { code: coupon.name ?? null, metaDays: coupon.metadata?.access_days };
  return NONE;
}

export const lookupPromo = (sessionId: string): Promise<PromoLookup> => promoFromSession(getStripe(), sessionId);
