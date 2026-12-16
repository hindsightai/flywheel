import { deriveTaskKey, Id, Slug, slugify, TaskKey } from "../../src/domain/slug";

describe("Slug", () => {
  it("accepts lowercase words joined by single hyphens", () => {
    expect(Slug.parse("acme")).toBe("acme");
    expect(Slug.parse("acme-video-2")).toBe("acme-video-2");
  });

  it("rejects uppercase, leading or trailing hyphens, doubled hyphens, and short values", () => {
    for (const bad of ["Acme", "-acme", "acme-", "acme--video", "a", "acme video", ""]) {
      expect(Slug.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe("slugify", () => {
  it("lowercases, strips accents, and collapses non-alphanumerics to single hyphens", () => {
    expect(slugify("Acme Video Co.")).toBe("acme-video-co");
    expect(slugify("  Content  Lead ")).toBe("content-lead");
    expect(slugify("Émilie's Café")).toBe("emilie-s-cafe");
  });

  it("returns an empty string when nothing usable remains", () => {
    expect(slugify("!!!")).toBe("");
  });
});

describe("TaskKey", () => {
  it("accepts 2 to 6 uppercase letters only", () => {
    expect(TaskKey.parse("OPS")).toBe("OPS");
    expect(TaskKey.parse("ACMEVI")).toBe("ACMEVI");
    for (const bad of ["A", "ABCDEFG", "abc", "OP1", ""]) expect(TaskKey.safeParse(bad).success, bad).toBe(false);
  });
});

describe("deriveTaskKey", () => {
  it("takes the letters of the slug, uppercased, truncated to six", () => {
    expect(deriveTaskKey("acme-video-2")).toBe("ACMEVI");
    expect(deriveTaskKey("ops")).toBe("OPS");
    expect(deriveTaskKey("ab")).toBe("AB");
  });

  it("falls back to Flywheel when fewer than two letters remain", () => {
    expect(deriveTaskKey("x1")).toBe("Flywheel");
    expect(deriveTaskKey("2024")).toBe("Flywheel");
  });
});

describe("Id", () => {
  it("accepts any RFC 9562 UUID and rejects other strings", () => {
    expect(Id.safeParse("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50").success).toBe(true);
    expect(Id.safeParse("not-an-id").success).toBe(false);
  });
});

describe("slugify clamping", () => {
  it("clamps to the Slug maximum without leaving a trailing hyphen", () => {
    const long = slugify("a".repeat(63) + " b" + "c".repeat(70));
    expect(long.length).toBeLessThanOrEqual(64);
    expect(long.endsWith("-")).toBe(false);
    expect(Slug.safeParse(long).success).toBe(true);
  });
  it("can yield a value too short for Slug, which callers must reject", () => {
    expect(slugify("A").length).toBe(1);
    expect(Slug.safeParse(slugify("A")).success).toBe(false);
  });
});
