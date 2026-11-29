/** S7-05 follow-up: the Users screen's "Fill it in now" (POST /api/admin/users/backfill-email). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { clearEmulators, testAuth, testDb } from "../helpers/db";

vi.mock("@/lib/firebase/admin", async () => {
  const db = await import("../helpers/db");
  return { getAdminDb: db.testDb, getAdminAuth: db.testAuth };
});
const { POST } = await import("@/app/api/admin/users/backfill-email/route");
let asUid = "boss";
const call = () => POST(new NextRequest("http://localhost/api/admin/users/backfill-email", { method: "POST", headers: { authorization: "Bearer t" } }));
const field = async (uid: string) => (await testDb().collection("users").doc(uid).get()).get("emailLower");

beforeEach(async () => {
  await clearEmulators();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  vi.stubEnv("ADMIN_UID", "boss");
  asUid = "boss";
  vi.spyOn(testAuth(), "verifyIdToken").mockImplementation((async () => ({ uid: asUid })) as never);
  const db = testDb();
  await db.collection("users").doc("u1").set({ email: "Mixed@Case.com", name: "One" });                         // has an address, no search field
  await db.collection("users").doc("u2").set({ name: "Two" });                                                  // no address in the profile; Auth knows it
  await db.collection("users").doc("u3").set({ email: "done@example.com", emailLower: "done@example.com" });    // already fine
  await db.collection("users").doc("u4").set({ name: "Four" });                                                 // no address anywhere
  await testAuth().createUser({ uid: "u2", email: "Two@Example.com" });
});

describe("POST /api/admin/users/backfill-email", () => {
  it("fills the search field from the profile, or from Auth when the profile has no address, and says what it could not", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ updated: 2, fromProfile: 1, fromAuth: 1, alreadyCorrect: 1, stillMissing: 1 });
    expect(await field("u1")).toBe("mixed@case.com");
    expect(await field("u2")).toBe("two@example.com");
    expect(await field("u3")).toBe("done@example.com");
    expect(await field("u4")).toBeUndefined();
    // nothing else on the profiles changed
    expect((await testDb().collection("users").doc("u1").get()).get("email")).toBe("Mixed@Case.com");
    expect((await testDb().collection("users").doc("u2").get()).get("email")).toBeUndefined();
  });

  it("is audited once with the counts, and running it again changes and records nothing", async () => {
    await call();
    const entries = async () => (await testDb().collection("audit_log").get()).docs.map((d) => d.data());
    const first = await entries();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ action: "users.backfill_email", actorUid: "boss", targetType: "user", targetId: "all" });
    const again = await (await call()).json();
    expect(again.updated).toBe(0);
    expect(await entries()).toHaveLength(1);
  });

  it("is for administrators only", async () => {
    asUid = "someone";
    expect((await call()).status).toBe(403);
    expect(await field("u1")).toBeUndefined();
  });
});
