import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { clearEmulators, testAuth, testDb } from "../helpers/db";
import { seedUser } from "../helpers/seed";

vi.mock("@/lib/firebase/admin", async () => {
  const db = await import("../helpers/db");
  return { getAdminDb: db.testDb, getAdminAuth: db.testAuth };
});

const { GET } = await import("@/app/api/user/subscription/route");
const get = () => GET(new NextRequest("http://localhost/api/user/subscription", { headers: { authorization: "Bearer t" } }));

beforeEach(async () => {
  await clearEmulators();
  vi.unstubAllEnvs();
  vi.spyOn(testAuth(), "verifyIdToken").mockResolvedValue({ uid: "u1" } as never);
  await seedUser("u1", { subscriptionStatus: "active", subscriptionExpiresAt: Date.now() + 86_400_000 });
});

describe("/api/user/subscription", () => {
  it("lets an active customer buy again (a purchase stacks on the time left), whatever BILLING_FULFIL_V2 says", async () => {
    expect(await (await get()).json()).toMatchObject({ isActive: true, canRenewEarly: true });
    vi.stubEnv("BILLING_FULFIL_V2", "1");
    expect(await (await get()).json()).toMatchObject({ isActive: true, canRenewEarly: true });
  });

  it("says whether a subscription will renew, so the subscribe and billing pages know what to offer", async () => {
    expect(await (await get()).json()).toMatchObject({ hasSubscription: false, autoRenew: false, billingStatus: null });
    await testDb().collection("users").doc("u1").set({ stripeSubscriptionId: "sub_1", autoRenew: true, billingStatus: "past_due" }, { merge: true });
    expect(await (await get()).json()).toMatchObject({ hasSubscription: true, autoRenew: true, billingStatus: "past_due" });
  });
});
