import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { isMissingIndexError, route, MISSING_INDEX_MESSAGE } = await import("@/lib/server/http");

describe("a missing Firestore index is told apart from a bug", () => {
  it("recognises the database's own refusal", () => {
    expect(isMissingIndexError(Object.assign(new Error("9 FAILED_PRECONDITION: The query requires an index. You can create it here: https://console.firebase.google.com/..."), { code: 9 }))).toBe(true);
    expect(isMissingIndexError(new Error("FAILED_PRECONDITION: the query requires an index"))).toBe(true);
  });
  it("does not mistake other errors for it", () => {
    expect(isMissingIndexError(new Error("boom"))).toBe(false);
    expect(isMissingIndexError(Object.assign(new Error("5 NOT_FOUND: no entity to update"), { code: 5 }))).toBe(false);
    expect(isMissingIndexError(Object.assign(new Error("9 FAILED_PRECONDITION: transaction is stale"), { code: 9 }))).toBe(false);
    expect(isMissingIndexError(null)).toBe(false);
  });
  it("route() answers 503 with an instruction instead of a bare 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const h = route("t", async () => { throw Object.assign(new Error("9 FAILED_PRECONDITION: The query requires an index."), { code: 9 }); });
    const res = await h(new Request("http://localhost/x"));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: MISSING_INDEX_MESSAGE, code: "index_missing" });
    const other = await route("t", async () => { throw new Error("boom"); })(new Request("http://localhost/x"));
    expect(other.status).toBe(500);
  });
});
