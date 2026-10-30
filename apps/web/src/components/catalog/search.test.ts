import { matches, stem } from "./search";

describe("catalog search", () => {
  it("stems the endings a person types", () => {
    expect(stem("competitive")).toBe("compet");
    expect(stem("competitors")).toBe("compet");
    expect(stem("battlecards")).toBe("battlecard");
  });

  it("matches on any stemmed word of the name, the one line or the category", () => {
    const item = { name: "Watch competitors and keep battlecards current", oneLine: "Reads what each competitor changed.", category: "sales" as const };
    expect(matches("competitive", item)).toBe(true);
    expect(matches("battlecard", item)).toBe(true);
    expect(matches("sales", item)).toBe(true);
    expect(matches("youtube", item)).toBe(false);
  });

  it("matches everything when nothing is typed", () => {
    expect(matches("  ", { name: "Grow organic traffic", oneLine: "", category: "marketing" })).toBe(true);
  });
});
