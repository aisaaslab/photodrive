/** Admin Users sorted by the date joined (GET /api/admin/users?sort=joined_desc | joined_asc). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { Timestamp } from "firebase-admin/firestore";
import { clearEmulators, testAuth, testDb } from "../helpers/db";

vi.mock("@/lib/firebase/admin", async () => {
  const db = await import("../helpers/db");
  return { getAdminDb: db.testDb, getAdminAuth: db.testAuth };
});
const { GET } = await import("@/app/api/admin/users/route");
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);
let asUid = "boss";
const get = (qs: string) => GET(new NextRequest(`http://localhost/api/admin/users?${qs}`, { headers: { authorization: "Bearer t" } }));
type Page = { users: { uid: string }[]; nextCursor: string | null; total: number; noJoinDate?: number };

beforeEach(async () => {
  await clearEmulators();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  vi.stubEnv("ADMIN_UID", "boss");
  asUid = "boss";
  vi.spyOn(testAuth(), "verifyIdToken").mockImplementation((async () => ({ uid: asUid })) as never);
  const db = testDb();
  // joined, oldest to newest: a (Timestamp, day 1), b (number, day 2), c (Timestamp, day 3), d (number, day 4), e (Timestamp, day 5); f has no date
  const rows: [string, unknown][] = [["a", Timestamp.fromMillis(T0 + 1 * DAY)], ["b", T0 + 2 * DAY], ["c", Timestamp.fromMillis(T0 + 3 * DAY)], ["d", T0 + 4 * DAY], ["e", Timestamp.fromMillis(T0 + 5 * DAY)], ["f", undefined]];
  for (const [id, createdAt] of rows) await db.collection("users").doc(id).set({ email: `${id}@example.com`, emailLower: `${id}@example.com`, ...(createdAt === undefined ? {} : { createdAt }) });
});

const walk = async (sort: string, limit: number) => {
  const order: string[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 10; i++) {
    const res = await get(`sort=${sort}&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    expect(res.status).toBe(200);
    const page = (await res.json()) as Page;
    order.push(...page.users.map((u) => u.uid));
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  return order;
};

describe("Users by date joined", () => {
  it("newest first, merging the Timestamp and the plain-number dates correctly, across pages", async () => {
    expect(await walk("joined_desc", 2)).toEqual(["e", "d", "c", "b", "a"]);
    expect(await walk("joined_desc", 50)).toEqual(["e", "d", "c", "b", "a"]);
  });

  it("oldest first", async () => {
    expect(await walk("joined_asc", 2)).toEqual(["a", "b", "c", "d", "e"]);
    expect(await walk("joined_asc", 3)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("says how many accounts have no recorded date, and the default order is still by e-mail", async () => {
    const dated = (await (await get("sort=joined_desc&limit=50")).json()) as Page;
    expect(dated.total).toBe(6);
    expect(dated.noJoinDate).toBe(1);
    const byEmail = (await (await get("limit=50")).json()) as Page;
    expect(byEmail.users.map((u) => u.uid)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(byEmail.noJoinDate).toBeUndefined();
  });

  it("a search or a status filter keeps its own order (the date sort belongs to the plain list)", async () => {
    const found = (await (await get("q=c%40&sort=joined_desc")).json()) as Page;
    expect(found.users.map((u) => u.uid)).toEqual(["c"]);
    expect(found.noJoinDate).toBeUndefined();
  });

  it("an unknown sort is refused, an old e-mail cursor does not break the date list, and customers cannot use it", async () => {
    expect((await get("sort=banana")).status).toBe(400);
    const first = (await (await get("limit=2")).json()) as Page; // e-mail order, with a cursor
    const res = await get(`sort=joined_desc&limit=2&cursor=${encodeURIComponent(first.nextCursor!)}`);
    expect(res.status).toBe(200);
    asUid = "someone";
    expect((await get("sort=joined_desc")).status).toBe(403);
  });
});
