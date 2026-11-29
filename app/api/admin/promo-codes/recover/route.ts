import { NextRequest, NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { requireAdmin } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { route } from "@/lib/server/http";
import { lookupPromo } from "@/lib/server/billing/promo-lookup";
import { StripeConfigError } from "@/lib/server/billing/stripe";
import { paymentsCol } from "@/lib/server/repos/collections";
import { normalizeCode } from "@/lib/shared/promo";

/** Payments looked up per request (each is one Stripe call); the screen repeats until none are left. */
const BATCH = 40;

/**
 * Admin-only: recover the promo code of free ($0) sign-ups whose payment record has none. Sign-ups made before the code was recorded (or
 * while Stripe could not be asked) show nowhere on the Promo codes screen; this asks Stripe which code each of them used and writes it on
 * the payment (`promoCode`, and `source: "free_code"` if missing). Never touches access, amounts or users. Audited with the counts.
 */
export const POST = route("admin.promo.recover", async (req: NextRequest) => {
  const admin = await requireAdmin(req);
  if (!admin.ok) return admin.response;

  const db = getAdminDb();
  const free = await paymentsCol(db).where("amountTotal", "==", 0).select("promoCode", "recoveryTried").get();
  const missing = free.docs.filter((d) => !normalizeCode(d.get("promoCode")) && d.get("recoveryTried") !== true);
  const batch = missing.slice(0, BATCH);

  let recovered = 0;
  let notFound = 0;
  try {
    for (const doc of batch) {
      const found = await lookupPromo(doc.id);
      const code = normalizeCode(found.code);
      if (code) {
        await doc.ref.update({ promoCode: code, source: "free_code" });
        recovered += 1;
      } else {
        // Stripe has no code for it (a free checkout without one): remember, so it is not asked about again.
        await doc.ref.update({ recoveryTried: true });
        notFound += 1;
      }
    }
  } catch (err) {
    if (err instanceof StripeConfigError) return NextResponse.json({ error: "Payments are not configured on this server" }, { status: 500 });
    throw err;
  }

  const result = { checked: batch.length, recovered, notFound, remaining: Math.max(0, missing.length - batch.length) };
  if (batch.length > 0) await writeAudit({ actorUid: admin.user.uid, action: "promo.recover", targetType: "promoCode", targetId: "all", after: result });
  return NextResponse.json(result);
});
