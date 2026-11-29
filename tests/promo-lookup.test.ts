import { describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

vi.mock("server-only", () => ({}));
const { promoFromSession } = await import("@/lib/server/billing/promo-lookup");

type Fake = { retrieve: ReturnType<typeof vi.fn>; promo?: ReturnType<typeof vi.fn> };
const stripeOf = (f: Fake) => ({ checkout: { sessions: { retrieve: f.retrieve } }, promotionCodes: { retrieve: f.promo ?? vi.fn() } }) as unknown as Stripe;
const session = (discount: unknown) => ({ total_details: { breakdown: { discounts: discount ? [{ discount }] : [] } } });

describe("promoFromSession: which code a free checkout used", () => {
  it("reads the expanded promotion code and the access_days on it", async () => {
    const retrieve = vi.fn().mockResolvedValue(session({ promotion_code: { code: "FREEYEAR", metadata: { access_days: "90" } } }));
    expect(await promoFromSession(stripeOf({ retrieve }), "cs_1")).toEqual({ code: "FREEYEAR", metaDays: "90" });
    expect(retrieve).toHaveBeenCalledTimes(1);
  });

  it("when Stripe refuses the deep expansion, asks again without it and fetches the promotion code by its id", async () => {
    const retrieve = vi.fn()
      .mockRejectedValueOnce(new Error("This property cannot be expanded"))
      .mockResolvedValueOnce(session({ promotion_code: "promo_123" }));
    const promo = vi.fn().mockResolvedValue({ code: "WELCOME", metadata: { access_days: "30" } });
    expect(await promoFromSession(stripeOf({ retrieve, promo }), "cs_2")).toEqual({ code: "WELCOME", metaDays: "30" });
    expect(promo).toHaveBeenCalledWith("promo_123");
  });

  it("when the discount has only a coupon (new or old API shape), uses the coupon's name", async () => {
    const a = vi.fn().mockResolvedValue(session({ source: { coupon: { name: "Launch gift", metadata: { access_days: "14" } } } }));
    expect(await promoFromSession(stripeOf({ retrieve: a }), "cs_3")).toEqual({ code: "Launch gift", metaDays: "14" });
    const b = vi.fn().mockResolvedValue(session({ coupon: { name: "Old shape" } }));
    expect((await promoFromSession(stripeOf({ retrieve: b }), "cs_4")).code).toBe("Old shape");
  });

  it("finds nothing (and never throws) when there is no discount, or Stripe cannot be reached", async () => {
    expect(await promoFromSession(stripeOf({ retrieve: vi.fn().mockResolvedValue(session(null)) }), "cs_5")).toEqual({ code: null, metaDays: undefined });
    expect(await promoFromSession(stripeOf({ retrieve: vi.fn().mockRejectedValue(new Error("down")) }), "cs_6")).toEqual({ code: null, metaDays: undefined });
    const retrieve = vi.fn().mockResolvedValue(session({ promotion_code: "promo_x" }));
    const promo = vi.fn().mockRejectedValue(new Error("no such promotion code"));
    expect((await promoFromSession(stripeOf({ retrieve, promo }), "cs_7")).code).toBeNull();
  });
});
