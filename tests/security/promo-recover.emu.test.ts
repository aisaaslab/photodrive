/** Used promo codes that were never recorded on the payment are recovered from Stripe (POST /api/admin/promo-codes/recover). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { clearEmulators, testAuth, testDb } from "../helpers/db";

vi.mock("@/lib/firebase/admin", async () => {
  const db = await import("../helpers/db");
  return { getAdminDb: db.testDb, getAdminAuth: db.testAuth };
});
const lookups: Record<string, { code: string | null; metaDays: unknown }> = {};
const asked: string[] = [];
vi.mock("@/lib/server/billing/promo-lookup", () => ({ lookupPromo: async (id: string) => { asked.push(id); return lookups[id] ?? { code: null, metaDays: undefined }; } }));

const { POST } = await import("@/app/api/admin/promo-codes/recover/route");
const { GET } = await import("@/app/api/admin/promo-codes/route");
let asUid = "boss";
const post = () => POST(new NextRequest("http://localhost/api/admin/promo-codes/recover", { method: "POST", headers: { authorization: "Bearer t" } }));
const get = () => GET(new NextRequest("http://localhost/api/admin/promo-codes", { headers: { authorization: "Bearer t" } }));
const pay = (id: string, o: Record<string, unknown>) => testDb().collection("payments").doc(id).set({ uid: "u", activatedAt: 1, ...o });

beforeEach(async () => {
  await clearEmulators();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const k of Object.keys(lookups)) delete lookups[k];
  asked.length = 0;
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  vi.stubEnv("ADMIN_UID", "boss");
  asUid = "boss";
  vi.spyOn(testAuth(), "verifyIdToken").mockImplementation((async () => ({ uid: asUid })) as never);
  await pay("cs_old1", { amountTotal: 0 });                       // used a code, never recorded
  await pay("cs_old2", { amountTotal: 0 });
  await pay("cs_nocode", { amountTotal: 0 });                     // a free checkout with no code at all
  await pay("cs_ok", { amountTotal: 0, promoCode: "FREEYEAR" });  // already recorded
  await pay("cs_paid", { amountTotal: 9900 });                    // a real payment: never asked about
  lookups.cs_old1 = { code: "freeyear", metaDays: undefined };
  lookups.cs_old2 = { code: "WELCOME", metaDays: undefined };
});

describe("promo codes that were used but never recorded", () => {
  it("the list says how many free sign-ups have no code on record", async () => {
    const d = await (await get()).json();
    expect(d.unrecorded).toBe(3);
    expect(d.recoverable).toBe(3);
  });

  it("asks Stripe only about free sign-ups without a code, writes what it finds (upper-cased) and remembers the ones with none", async () => {
    const r = await (await post()).json();
    expect(r).toEqual({ checked: 3, recovered: 2, notFound: 1, remaining: 0 });
    expect(asked.sort()).toEqual(["cs_nocode", "cs_old1", "cs_old2"]);
    const doc = async (id: string) => (await testDb().collection("payments").doc(id).get()).data()!;
    expect(await doc("cs_old1")).toMatchObject({ promoCode: "FREEYEAR", source: "free_code", amountTotal: 0 });
    expect(await doc("cs_old2")).toMatchObject({ promoCode: "WELCOME", source: "free_code" });
    expect(await doc("cs_nocode")).toMatchObject({ recoveryTried: true });
    expect((await doc("cs_nocode")).promoCode).toBeUndefined();
    expect(await doc("cs_paid")).toEqual({ uid: "u", activatedAt: 1, amountTotal: 9900 });
  });

  it("the counts now show on the Promo codes list, and a second run asks Stripe about nothing", async () => {
    await post();
    await testDb().collection("promoCodes").doc("FREEYEAR").set({ accessDays: 365, active: true, createdAt: 1 });
    const d = await (await get()).json();
    expect(d.rules.find((r: { code: string }) => r.code === "FREEYEAR").redemptions).toBe(2); // cs_ok + the recovered cs_old1
    expect(d.unmanaged).toEqual([{ code: "WELCOME", redemptions: 1 }]);
    expect(d.unrecorded).toBe(1); // the one with no code at all
    expect(d.recoverable).toBe(0);
    asked.length = 0;
    expect(await (await post()).json()).toEqual({ checked: 0, recovered: 0, notFound: 0, remaining: 0 });
    expect(asked).toEqual([]);
  });

  it("is audited once with the counts, and is for administrators only", async () => {
    await post();
    const entries = (await testDb().collection("audit_log").get()).docs.map((x) => x.data());
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ action: "promo.recover", actorUid: "boss", targetType: "promoCode" });
    asUid = "someone";
    expect((await post()).status).toBe(403);
  });
});
