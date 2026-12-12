import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { parseJson, route } from "@/lib/server/http";
import { getRateLimiter, rateLimitHeaders } from "@/lib/server/rate-limit";
import { requestLogger } from "@/lib/server/log";
import { StripeConfigError } from "@/lib/server/billing/stripe";
import { setRenewal } from "@/lib/server/billing/subscription";

const Body = z.object({ renew: z.boolean() });

/**
 * Turn automatic renewal off or back on for the signed-in customer's own subscription. Turning it off never cuts access short: the customer keeps
 * everything they have paid for until the current period ends, and is simply not charged again. Turning it back on before then resumes billing.
 */
export const POST = route("user.subscription.renewal.post", async (req: NextRequest) => {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { uid } = auth.user;

  const limit = await getRateLimiter().limit({ name: "user-renewal", id: uid, limit: 10, windowSec: 60 });
  if (!limit.allowed) return NextResponse.json({ error: "Too many requests" }, { status: 429, headers: rateLimitHeaders(limit) });

  const parsed = await parseJson(req, Body, { message: "Invalid request" });
  if (!parsed.ok) return parsed.response;

  try {
    const r = await setRenewal(uid, parsed.data.renew);
    if (!r.ok) {
      return NextResponse.json(
        { error: r.reason === "ended" ? "This subscription has already ended. Subscribe again to continue." : "You have no subscription to change." },
        { status: 409 },
      );
    }
    return NextResponse.json({ ok: true, autoRenew: r.autoRenew, endsAt: r.endsAt });
  } catch (err) {
    if (err instanceof StripeConfigError) {
      requestLogger(req, "user.subscription.renewal").error(err.message);
      return NextResponse.json({ error: "Payments are not configured" }, { status: 500 });
    }
    throw err;
  }
});
