import { describe, expect, it } from "vitest";
import { beginReview, requestCorrections } from "../../src/services/delivery-review";

const item = (key: string, revisionId: string) => ({ key, revisionId, workProductId: key + "-id", sha256: null });
const first = { direction: "route", snapshot: "v1", specRevisionId: "plan", inventory: [item("map", "a"), item("hours", "b")] };
const next = { ...first, snapshot: "v2", inventory: [item("map", "c"), item("hours", "b")] };
const opened = () => beginReview(first, null, "writer");
const change = () => requestCorrections(opened(), "reviewer", "Wrong entrance", ["map"]);

describe("the scope of a delivery correction", () => {
  it("keeps the prior finding through a fresh session and gives a different result its own correction", () => {
    const second = beginReview(next, change(), "writer2");
    expect(second).toMatchObject({ reads: {}, generation: 2, correction: { assessment: "Wrong entrance", changedKeys: ["map"] } });
    const hours = requestCorrections(second, "reviewer2", "Closed on Sunday", ["hours"]);
    expect(hours.status).toBe("changes");
    const last = beginReview({ ...next, snapshot: "v3" }, hours, "writer3");
    expect(requestCorrections(last, "reviewer3", "Still closed", ["hours"]).status).toBe("unresolved");
  });
  it("does not grant a new budget for a renamed, unchanged or already reviewed product", () => {
    const second = beginReview(next, change(), "owner");
    expect(requestCorrections(second, "r", "Wrong map", ["map"]).status).toBe("unresolved");
    expect(() => requestCorrections(second, "r", "Missing", ["unknown"])).toThrow(/key/);
    const same = beginReview(first, change(), "owner");
    expect(requestCorrections(same, "r", "No progress", ["hours"]).status).toBe("unresolved");
    const renamed = beginReview({ ...next, inventory: [{ ...item("map", "c"), key: "new" }] }, change(), "owner");
    expect(requestCorrections(renamed, "r", "Again", ["new"]).status).toBe("unresolved");
  });
  it("starts over only on a new user direction and preserves the unscoped single correction limit", () => {
    const generic = requestCorrections(opened(), "r", "Missing");
    const second = beginReview(next, generic, "w");
    const unresolved = requestCorrections(second, "r2", "Again", ["hours"]);
    expect(unresolved.status).toBe("unresolved");
    expect(() => beginReview(next, unresolved, "w")).toThrow(/Unresolved/);
    const fresh = beginReview({ ...next, direction: "different" }, unresolved, "w");
    expect(fresh.corrections).toBe(0);
    expect(fresh.correction).toBeUndefined();
  });
});
