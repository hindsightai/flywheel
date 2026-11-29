import { HindsightError } from "../src/errors";
import { createFakeHindsight } from "../src/fake";

const disposition = { skepticism: 2, literalism: 4, empathy: 3 };

describe("createFakeHindsight", () => {
  it("ensureBank creates a bank and a second call resyncs it", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "Ship videos", disposition });
    expect(hs.banks.get("hos-acme")).toMatchObject({ reflectMission: "Ship videos", disposition });
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "Ship better videos", disposition: { ...disposition, empathy: 5 } });
    expect(hs.banks.get("hos-acme")?.reflectMission).toBe("Ship better videos");
    expect(hs.banks.get("hos-acme")?.disposition.empathy).toBe(5);
    expect(hs.calls).toEqual([
      { operation: "ensureBank", bankId: "hos-acme" },
      { operation: "ensureBank", bankId: "hos-acme" },
    ]);
  });

  it("fails every operation with a HindsightError while unreachable, then recovers", async () => {
    const hs = createFakeHindsight();
    hs.setUnreachable("connect ECONNREFUSED 127.0.0.1:8888");
    const err = await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "ensureBank", bankId: "hos-acme" });
    expect((err as Error).message).toContain("ECONNREFUSED");
    expect(hs.banks.size).toBe(0);
    hs.setUnreachable(null);
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    expect(hs.banks.has("hos-acme")).toBe(true);
  });

  it("deleteBank is idempotent", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    await hs.deleteBank("hos-acme");
    await expect(hs.deleteBank("hos-acme")).resolves.toBeUndefined();
    expect(hs.banks.has("hos-acme")).toBe(false);
  });

  it("reset forgets banks and calls and clears the unreachable flag", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    hs.setUnreachable("down");
    hs.reset();
    expect(hs.banks.size).toBe(0);
    expect(hs.calls).toEqual([]);
    await expect(hs.deleteBank("hos-acme")).resolves.toBeUndefined();
    expect(hs.calls).toEqual([{ operation: "deleteBank", bankId: "hos-acme" }]);
  });
});
