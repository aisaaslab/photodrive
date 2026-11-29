import { NextRequest, NextResponse } from "next/server";
import { getAdminAuth, getAdminDb } from "@/lib/firebase/admin";
import { requireAdmin } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { route } from "@/lib/server/http";
import { applyEmailLower, emailLowerFromAuth, planEmailLower, readEmailProfiles } from "@/lib/server/migrations/backfill-email-lower";

/**
 * Admin-only: fill in the e-mail search field (`users/{uid}.emailLower`) for accounts created before it existed (S7-05), from the Users
 * screen instead of a command line. The same rules as `scripts/migrations/backfill-email-lower.ts`: one field added per profile, nothing
 * else touched, re-running is harmless. A profile with no e-mail of its own gets the address from Firebase Auth. Audited once, with the counts.
 */
export const POST = route("admin.users.backfill-email", async (req: NextRequest) => {
  const admin = await requireAdmin(req);
  if (!admin.ok) return admin.response;

  const db = getAdminDb();
  const profiles = await readEmailProfiles(db);
  const plan = planEmailLower(profiles);
  const existing = new Map(profiles.map((p) => [p.uid, p.emailLower]));
  const fromAuth = plan.noEmail.length ? await emailLowerFromAuth(getAdminAuth(), plan.noEmail, existing) : { changes: [], alreadyCorrect: 0, stillMissing: [] as string[] };
  const changes = [...plan.changes, ...fromAuth.changes];
  const updated = changes.length ? await applyEmailLower(db, changes) : 0;
  const result = { updated, fromProfile: plan.changes.length, fromAuth: fromAuth.changes.length, alreadyCorrect: plan.unchanged + fromAuth.alreadyCorrect, stillMissing: fromAuth.stillMissing.length };

  if (updated > 0) {
    await writeAudit({ actorUid: admin.user.uid, action: "users.backfill_email", targetType: "user", targetId: "all", after: result });
  }
  return NextResponse.json(result);
});
