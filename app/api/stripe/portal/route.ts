import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { route } from "@/lib/server/http";
import { getRateLimiter, rateLimitHeaders } from "@/lib/server/rate-limit";
import { requestLogger } from "@/lib/server/log";
import { getStripe, StripeConfigError } from "@/lib/server/billing/stripe";
import { usersCol } from "@/lib/server/repos/collections";

/**
 * A link to Stripe's customer portal, where the signed-in customer updates the card their subscription is charged to and sees their
 * invoices. (Cancelling is done in the app, see /api/user/subscription/renewal.) Needs the portal to be switched on once in the Stripe
 * dashboard (Settings > Billing > Customer portal); until then Stripe refuses and the customer is told to contact support.
 */
export const POST = route("stripe.portal.post", async (req: NextRequest) => {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { uid } = auth.user;
  const log = requestLogger(req, "stripe.portal");

  const limit = await getRateLimiter().limit({ name: "stripe-portal", id: uid, limit: 10, windowSec: 60 });
  if (!limit.allowed) return NextResponse.json({ error: "Too many requests" }, { status: 429, headers: rateLimitHeaders(limit) });

  const customerId = (await usersCol().doc(uid).get()).data()?.stripeCustomerId as string | undefined;
  if (!customerId) return NextResponse.json({ error: "You have no payment details on file yet." }, { status: 409 });

  try {
    const appUrl = process.env.APP_URL ?? new URL(req.url).origin;
    const session = await getStripe().billingPortal.sessions.create({ customer: customerId, return_url: `${appUrl}/dashboard/billing` });
    return NextResponse.json({ url: session.url });
  } catch (err) {
    if (err instanceof StripeConfigError) {
      log.error(err.message);
      return NextResponse.json({ error: "Payments are not configured" }, { status: 500 });
    }
    log.error("customer portal could not be opened", { uid, err: String(err) });
    return NextResponse.json({ error: "Could not open the payment settings. Please contact support." }, { status: 502 });
  }
});
