import { isLockConflict, retryOnLockConflict } from "../../src/db/errors";

/** A postgres.js error wrapped the way drizzle wraps it. */
const pgError = (code: string) => Object.assign(new Error("Failed query"), { cause: Object.assign(new Error(code === "40P01" ? "deadlock detected" : "other"), { code }) });

/**
 * Part 9 pass test, M7: one `set_dependencies` call met a deadlock in Postgres and answered 500. Postgres aborts one
 * transaction of a deadlock. The same transaction succeeds when it runs again.
 */
describe("retryOnLockConflict", () => {
  it("knows a deadlock and a serialization failure from any other error", () => {
    expect(isLockConflict(pgError("40P01"))).toBe(true);
    expect(isLockConflict(pgError("40001"))).toBe(true);
    expect(isLockConflict(pgError("23505"))).toBe(false);
    expect(isLockConflict(new Error("plain"))).toBe(false);
  });

  it("runs the work again after a deadlock, and gives back its result", async () => {
    let calls = 0;
    const result = await retryOnLockConflict(async () => {
      calls += 1;
      if (calls === 1) throw pgError("40P01");
      return "done";
    });
    expect(result).toBe("done");
    expect(calls).toBe(2);
  });

  it("stops after three tries, and never runs the work again for any other error", async () => {
    let calls = 0;
    await expect(retryOnLockConflict(async () => {
      calls += 1;
      throw pgError("40P01");
    })).rejects.toThrow("Failed query");
    expect(calls).toBe(3);
    calls = 0;
    await expect(retryOnLockConflict(async () => {
      calls += 1;
      throw pgError("23505");
    })).rejects.toThrow("Failed query");
    expect(calls).toBe(1);
  });
});
