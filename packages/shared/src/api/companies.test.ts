import { CompanyCreate, CompanyMemory, CompanyPatch, DEFAULT_DISPOSITION } from "./companies";

describe("CompanyCreate", () => {
  it("applies defaults for description, mission, and settings", () => {
    const c = CompanyCreate.parse({ name: "Acme", slug: "acme" });
    expect(c).toEqual({ name: "Acme", slug: "acme", description: "", mission: "", settings: { disposition: DEFAULT_DISPOSITION } });
  });

  it("trims the name and accepts an explicit task key", () => {
    const c = CompanyCreate.parse({ name: "  Acme ", slug: "acme", taskKey: "ACM" });
    expect(c.name).toBe("Acme");
    expect(c.taskKey).toBe("ACM");
  });

  it("rejects a bad slug, a bad task key, and a disposition outside 1-5", () => {
    expect(CompanyCreate.safeParse({ name: "Acme", slug: "Acme" }).success).toBe(false);
    expect(CompanyCreate.safeParse({ name: "Acme", slug: "acme", taskKey: "acm" }).success).toBe(false);
    expect(
      CompanyCreate.safeParse({ name: "Acme", slug: "acme", settings: { disposition: { skepticism: 0, literalism: 3, empathy: 3 } } }).success,
    ).toBe(false);
  });
});

describe("CompanyPatch", () => {
  it("requires at least one field and rejects unknown or immutable ones", () => {
    expect(CompanyPatch.safeParse({}).success).toBe(false);
    expect(CompanyPatch.safeParse({ slug: "other" }).success).toBe(false);
    expect(CompanyPatch.safeParse({ taskKey: "OPS" }).success).toBe(false);
    expect(CompanyPatch.parse({ mission: "Ship videos" })).toEqual({ mission: "Ship videos" });
  });
});

describe("CompanyMemory", () => {
  it("round-trips the §7 shape with nullable timestamps and an optional link", () => {
    const m = CompanyMemory.parse({
      bankId: "hos-acme",
      memories: 0,
      documents: 0,
      observations: 0,
      mentalModels: 0,
      lastMemoryWriteAt: null,
      lastConsolidatedAt: null,
      pendingOperations: 0,
      failedOperations: 0,
    });
    expect(m.hindsightUrl).toBeUndefined();
  });
});
