import { HindsightError } from "../src/errors";
import type { ReflectInput } from "../src/banks";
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
    await expect(hs.listDirectives("hos-acme")).rejects.toMatchObject({ status: 404 });
    expect(hs.calls).toEqual([{ operation: "listDirectives", bankId: "hos-acme" }]);
  });


  it("reflect returns the answer set for the first matching query and records the call", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    const result = { text: "A rule.", structured: { rule: "x" }, basedOn: { memoryIds: ["m1"], mentalModelIds: [], directiveIds: [] } };
    hs.setReflectAnswer("hos-acme", (q) => q.includes("rule"), result);
    await expect(hs.reflect("hos-acme", { query: "Make a rule" })).resolves.toEqual(result);
    expect(hs.calls.at(-1)).toMatchObject({ operation: "reflect", bankId: "hos-acme", input: { query: "Make a rule" } });
    const input = { query: "Changed later" };
    await hs.reflect("hos-acme", input);
    input.query = "Changed";
    expect((hs.calls.at(-1)?.input as ReflectInput | undefined)?.query).toBe("Changed later");
    await hs.reflect("nope", { query: "Unknown bank" }).catch(() => undefined);
    expect((hs.calls.at(-1)?.input as ReflectInput | undefined)?.query).toBe("Unknown bank");
  });
  it("reflect returns an empty answer when no matcher fits", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    hs.setReflectAnswer("hos-acme", (q) => q.includes("rule"), { text: "A rule.", structured: null, basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] } });
    await expect(hs.reflect("hos-acme", { query: "Other" })).resolves.toEqual({ text: "", structured: null, basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] } });
  });
  it("reflect answers are per bank, and reset clears them", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "a", reflectMission: "", disposition });
    await hs.ensureBank({ bankId: "b", reflectMission: "", disposition });
    hs.setReflectAnswer("a", () => true, { text: "from a", structured: null, basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] } });
    expect((await hs.reflect("b", { query: "q" })).text).toBe("");
    hs.reset();
    await hs.ensureBank({ bankId: "a", reflectMission: "", disposition });
    expect((await hs.reflect("a", { query: "q" })).text).toBe("");
  });
  it("setReflectError makes the next reflect throw, once", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    hs.setReflectError("hos-acme", new HindsightError({ operation: "reflect", bankId: "hos-acme", message: "boom" }));
    await expect(hs.reflect("hos-acme", { query: "q" })).rejects.toThrow("boom");
    await expect(hs.reflect("hos-acme", { query: "q" })).resolves.toMatchObject({ text: "" });
  });
  it("importTemplate makes a missing bank, and a second import of one directive keeps its id", async () => {
    const hs = createFakeHindsight();
    const directive = { name: "person-outranks", content: "One.", priority: 1000, isActive: true, tags: [] };
    await hs.importTemplate("a", { directives: [directive] });
    const [first] = await hs.listDirectives("a");
    await hs.importTemplate("a", { directives: [{ ...directive, content: "Two." }] });
    expect(await hs.listDirectives("a")).toEqual([{ ...directive, content: "Two.", id: first!.id }]);
  });
  it("directives are per bank, a returned directive is a copy, and reset clears them", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "a", reflectMission: "", disposition });
    await hs.ensureBank({ bankId: "b", reflectMission: "", disposition });
    const made = await hs.writeDirective("a", { name: "rule:a", content: "One.", priority: 1, isActive: true, tags: ["t"] }, null);
    made.tags.push("changed");
    expect((await hs.listDirectives("a"))[0]!.tags).toEqual(["t"]);
    expect(await hs.listDirectives("b")).toEqual([]);
    hs.reset();
    await hs.ensureBank({ bankId: "a", reflectMission: "", disposition });
    expect(await hs.listDirectives("a")).toEqual([]);
  });
  it("writeDirective writes by id or makes a new one, and deleteDirective deletes by id, with no list", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "a", reflectMission: "", disposition });
    const made = await hs.writeDirective("a", { name: "rule:a", content: "One.", priority: 1, isActive: true, tags: [] }, null);
    const changed = await hs.writeDirective("a", { name: "rule:a", content: "Two.", priority: 2, isActive: true, tags: [] }, made.id);
    expect(changed.id).toBe(made.id);
    expect(await hs.listDirectives("a")).toEqual([changed]);
    await expect(hs.writeDirective("a", { name: "rule:b", content: "x", priority: 1, isActive: true, tags: [] }, "nope")).rejects.toMatchObject({ status: 404 });
    await hs.deleteDirective("a", made.id);
    await hs.deleteDirective("a", made.id);
    expect(await hs.listDirectives("a")).toEqual([]);
    expect(hs.calls.filter((call) => call.operation === "listDirectives")).toHaveLength(2);
    expect(hs.calls.find((call) => call.operation === "writeDirective")?.input).toEqual({ name: "rule:a", content: "One.", priority: 1, isActive: true, tags: [] });
  });
  it("directive calls fail for an unknown bank", async () => {
    const hs = createFakeHindsight();
    await expect(hs.listDirectives("nope")).rejects.toMatchObject({ operation: "listDirectives", status: 404 });
  });
});
