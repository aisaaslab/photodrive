import "server-only";
import { AggregateField, Timestamp, type Firestore, type Query } from "firebase-admin/firestore";
import { getAdminAuth, getAdminDb } from "@/lib/firebase/admin";
import { listAllPlans } from "@/lib/plans";
import { galleriesCol, paymentsCol, systemStateDoc, usersCol } from "./collections";
import { toMs } from "@/lib/server/migrations/restore-created-at";
import { fromMinorUnits } from "@/lib/shared/money";
import { createLogger } from "@/lib/server/log";

/**
 * The numbers on the admin overview (S7-04, SEC-5). The old endpoint read every user, gallery and payment on every page view and
 * listed up to 1,000 Auth accounts; that stops working long before a business is large. Now:
 *
 *  - totals come from Firestore aggregation queries (`count()` and `sum()`), which are computed by the database from its indexes and
 *    never load documents: ten thousand users cost about ten reads, not ten thousand;
 *  - only the users with active access are read (three fields each) to split them into monthly, yearly and comp;
 *  - the result is stored in ONE document (`system_state/stats-overview`) and the endpoint serves that document; it is recomputed when it
 *    is older than ten minutes and every night by `/api/cron/stats-recompute`, so a stale or lost document can never be wrong for long;
 *  - revenue is reported per currency, never summed across currencies (PAY-6).
 *
 * Deliberate difference from the first design ("incremental counters"): recomputing from the database is always correct, with no
 * counter to drift when a code path forgets to update it, and the cost is bounded by the cache.
 */
export const OVERVIEW_TTL_MS = 10 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
/** Far-future sentinel used for "lifetime / comp" access (Jan 1, 3000). */
const LIFETIME = 32503680000000;

export type OverviewPerson = { uid: string; email: string; displayName: string; photoURL: string | null };
export type Overview = {
  computedAt: number;
  stats: {
    totalUsers: number; newUsers7d: number; newUsers30d: number;
    activeSubscriptions: number; monthlySubscriptions: number; yearlySubscriptions: number; compSubscriptions: number;
    freeCodeSignups: number; totalGalleries: number; newGalleries30d: number;
    /** Major units per currency, e.g. { usd: 1234.5, eur: 99, jpy: 4800 } (a yen is a major unit: not divided by 100). */
    revenueByCurrency: Record<string, number>;
    /** The same in each currency's minor units (cents, or whole yen), exactly as Stripe reports them: what `formatMoney` wants. */
    revenueMinor: Record<string, number>;
    /** Kept for the existing overview page: the USD figure. */
    revenueUsd: number;
    paymentCount: number; expiringSoonCount: number; planCount: number; publicPlanCount: number;
  };
  expiringSoon: (OverviewPerson & { expiresAt: number; daysLeft: number; planName: string | null })[];
  recentUsers: (OverviewPerson & { createdAt: number | null; subscriptionActive: boolean })[];
  /** Parts of the overview that could not be read (the rest is still shown). The real error is in the server log. */
  warnings?: string[];
};

const countOf = async (q: { count(): { get(): Promise<{ data(): { count: number } }> } }) => (await q.count().get()).data().count;

/** Sign-up dates are stored as Firestore Timestamps (client writes) and, for restored profiles, sometimes as numbers; a range query only
 * matches its own type, so count both. Galleries store plain numbers. */
async function countSince(q: Query, field: string, sinceMs: number, types: ("timestamp" | "number")[] = ["timestamp", "number"]): Promise<number> {
  const parts = await Promise.all(types.map((t) => countOf(q.where(field, ">=", t === "timestamp" ? Timestamp.fromMillis(sinceMs) : sinceMs))));
  return parts.reduce((a, b) => a + b, 0);
}

async function people(uids: string[]): Promise<Map<string, OverviewPerson>> {
  const out = new Map<string, OverviewPerson>();
  if (uids.length === 0) return out;
  const found = await getAdminAuth().getUsers(uids.map((uid) => ({ uid })));
  for (const u of found.users) out.set(u.uid, { uid: u.uid, email: u.email ?? "", displayName: u.displayName ?? "", photoURL: u.photoURL ?? null });
  return out;
}

/** Sum of `amountTotal` for one currency. The database's own `sum()` is used; if it cannot run (for example a missing index in
 * production, which the emulator does not enforce) the amounts are added up from a read of that currency's payments instead. */
async function sumCurrency(payments: Query, currency: string): Promise<number> {
  const q = payments.where("currency", "==", currency);
  try {
    const sum = await q.aggregate({ total: AggregateField.sum("amountTotal") }).get();
    return Math.round(Number(sum.data().total ?? 0));
  } catch {
    const snap = await q.select("amountTotal").get();
    return snap.docs.reduce((t, d) => t + (typeof d.get("amountTotal") === "number" ? (d.get("amountTotal") as number) : 0), 0);
  }
}

export async function computeOverview(db: Firestore = getAdminDb(), now = Date.now()): Promise<Overview> {
  const users = usersCol(db);
  const galleries = galleriesCol(db);
  const payments = paymentsCol(db);
  const log = createLogger({ scope: "admin.stats" });
  const warnings: string[] = [];
  /** One failing part must not take the whole overview down: it is logged (with the database's own message, which names a missing
   * index and gives the link to create it) and reported as a warning, and the rest of the numbers are still shown. */
  const safe = async <T,>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
    try { return await fn(); } catch (err) { log.error(`overview part failed: ${label}`, { err }); warnings.push(label); return fallback; }
  };

  const [totalUsers, newUsers7d, newUsers30d, totalGalleries, newGalleries30d, freeCodeSignups, paidCount, plans] = await Promise.all([
    safe("user count", () => countOf(users), 0),
    safe("new users (7 days)", () => countSince(users, "createdAt", now - 7 * DAY), 0),
    safe("new users (30 days)", () => countSince(users, "createdAt", now - 30 * DAY), 0),
    safe("gallery count", () => countOf(galleries), 0),
    safe("new galleries (30 days)", () => countSince(galleries, "createdAt", now - 30 * DAY, ["number"]), 0),
    safe("free-code sign-ups", () => countOf(payments.where("amountTotal", "==", 0)), 0), // $0 checkouts are free-code sign-ups, not payments
    safe("payment count", () => countOf(payments.where("amountTotal", ">", 0)), 0),
    safe("plans", () => listAllPlans(), [] as Awaited<ReturnType<typeof listAllPlans>>),
  ]);

  // Users whose access has not run out, three or four fields each. Same rule as before: status "active" and not expired.
  const candidates = await safe("subscriptions", () => users.where("subscriptionExpiresAt", ">", now).select("subscriptionStatus", "planInterval", "compGranted", "planName", "name", "subscriptionExpiresAt").get(), null);
  const active = (candidates?.docs ?? []).filter((d) => d.get("subscriptionStatus") === "active");
  let monthly = 0, yearly = 0, comp = 0;
  for (const d of active) {
    if (d.get("compGranted") === true) comp += 1;
    const interval = d.get("planInterval");
    if (interval === "monthly") monthly += 1;
    else if (interval === "yearly") yearly += 1;
  }
  const expiring = active
    .map((d) => ({ id: d.id, at: d.get("subscriptionExpiresAt") as number, planName: (d.get("planName") as string | undefined) ?? null, name: (d.get("name") as string | undefined) ?? "" }))
    .filter((x) => typeof x.at === "number" && x.at < LIFETIME && x.at - now <= 30 * DAY)
    .sort((a, b) => a.at - b.at);
  const expiringTop = expiring.slice(0, 10);

  // Revenue per currency (PAY-6): the database sums each currency; the currencies come from the plans and the latest payments.
  const recentPayments = await safe("payments", () => payments.orderBy("activatedAt", "desc").limit(200).select("currency").get(), null);
  const currencies = new Set<string>(["usd"]);
  for (const p of plans) if (p.currency) currencies.add(p.currency.toLowerCase());
  for (const d of recentPayments?.docs ?? []) { const c = d.get("currency"); if (typeof c === "string" && c) currencies.add(c.toLowerCase()); }
  const revenueByCurrency: Record<string, number> = {};
  const revenueMinor: Record<string, number> = {};
  for (const currency of currencies) {
    const total = await safe(`revenue (${currency})`, () => sumCurrency(payments, currency), 0);
    if (total > 0) {
      revenueMinor[currency] = total;
      revenueByCurrency[currency] = fromMinorUnits(total, currency); // by the currency's own minor unit: ¥4,800 is 4800, not 48 (PAY-6)
    }
  }

  const recent = await safe("recent sign-ups", () => users.orderBy("createdAt", "desc").limit(5).select("name", "createdAt", "subscriptionStatus", "subscriptionExpiresAt").get(), null);
  const recentDocs = recent?.docs ?? [];
  const who = await safe("account names", () => people([...new Set([...expiringTop.map((x) => x.id), ...recentDocs.map((d) => d.id)])]), new Map<string, OverviewPerson>());
  const person = (uid: string, fallbackName = ""): OverviewPerson => {
    const found = who.get(uid);
    return found ? { ...found, displayName: fallbackName || found.displayName } : { uid, email: "", displayName: fallbackName, photoURL: null };
  };

  return {
    computedAt: now,
    stats: {
      totalUsers, newUsers7d, newUsers30d, activeSubscriptions: active.length, monthlySubscriptions: monthly, yearlySubscriptions: yearly, compSubscriptions: comp,
      freeCodeSignups, totalGalleries, newGalleries30d, revenueByCurrency, revenueMinor, revenueUsd: revenueByCurrency.usd ?? 0, paymentCount: paidCount,
      expiringSoonCount: expiring.length, planCount: plans.length, publicPlanCount: plans.filter((p) => p.active && p.isPublic).length,
    },
    expiringSoon: expiringTop.map((x) => ({ ...person(x.id, x.name), expiresAt: x.at, daysLeft: Math.max(0, Math.ceil((x.at - now) / DAY)), planName: x.planName })),
    recentUsers: recentDocs.map((d) => ({
      ...person(d.id, (d.get("name") as string | undefined) ?? ""),
      createdAt: toMs(d.get("createdAt")),
      subscriptionActive: d.get("subscriptionStatus") === "active" && ((d.get("subscriptionExpiresAt") as number | undefined) ?? 0) > now,
    })),
    ...(warnings.length ? { warnings } : {}),
  };
}

const overviewDoc = (db: Firestore) => systemStateDoc("stats-overview", db);

/** Compute now and store it, replacing the stored document. */
export async function recomputeOverview(db: Firestore = getAdminDb(), now = Date.now()): Promise<Overview> {
  const overview = await computeOverview(db, now);
  // Storing the result is only a cache: if it cannot be written (or holds a value Firestore refuses, such as `undefined`) the numbers
  // are still returned, and the problem is logged.
  try { await overviewDoc(db).set(JSON.parse(JSON.stringify(overview))); } catch (err) { createLogger({ scope: "admin.stats" }).error("could not store the overview", { err }); }
  return overview;
}

/** A forced refresh is ignored when the stored numbers are younger than this, so the button cannot be used to hammer the database. */
export const REFRESH_MIN_AGE_MS = 30 * 1000;

/**
 * The stored overview if it is younger than ten minutes, otherwise a fresh one (which is stored). One document read in the common case.
 * `refresh` asks for a recompute now, unless the stored numbers are under 30 seconds old.
 */
export async function readOverview(db: Firestore = getAdminDb(), now = Date.now(), opts: { refresh?: boolean } = {}): Promise<{ overview: Overview; cached: boolean }> {
  const snap = await overviewDoc(db).get();
  const stored = snap.exists ? (snap.data() as Overview) : null;
  const age = stored && typeof stored.computedAt === "number" ? now - stored.computedAt : Infinity;
  const wanted = opts.refresh ? REFRESH_MIN_AGE_MS : OVERVIEW_TTL_MS;
  if (stored && age < wanted) return { overview: stored, cached: true };
  return { overview: await recomputeOverview(db, now), cached: false };
}
