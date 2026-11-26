import { matches, stem } from "../../../src/components/catalog/search";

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

  /** The stem of a plural can be shorter than the singular a person types: "opportunit" against "opportunity". */
  it("finds a singular from the plural the catalog carries", () => {
    expect(matches("opportunity", { name: "Look for investment opportunities", oneLine: "Reads the sources and writes a memo.", category: "research" })).toBe(true);
    expect(matches("employee", { name: "Onboard new employees", oneLine: "Gets the accounts and the meetings ready.", category: "people" })).toBe(true);
    expect(matches("invoice", { name: "Send invoices and collect payment", oneLine: "Chases every closed deal.", category: "finance" })).toBe(true);
  });

  it("matches everything when nothing is typed", () => {
    expect(matches("  ", { name: "Grow organic traffic", oneLine: "", category: "marketing" })).toBe(true);
  });
});
