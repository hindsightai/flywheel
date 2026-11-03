import catalogue from "./catalogue.json" with { type: "json" };
import { CONNECTOR_KIND_KEYS, CONNECTOR_KINDS, findKind, kindsOf } from "./kinds";

const identities = new Set((catalogue as { connectors: { identity: string }[] }).connectors.map((entry) => entry.identity));

describe("the connector kinds", () => {
  it("lists the 25 kinds, in order", () => {
    expect(CONNECTOR_KINDS.map((kind) => kind.key)).toEqual([...CONNECTOR_KIND_KEYS]);
    expect(CONNECTOR_KIND_KEYS).toHaveLength(25);
  });

  it("names only identities that are in the catalogue", () => {
    for (const kind of CONNECTOR_KINDS) for (const tool of kind.tools) expect(identities.has(tool.identity), `${kind.key}/${tool.identity}`).toBe(true);
  });

  it("gives each kind a label, a phrase, a job and at least two tools, each named once", () => {
    for (const kind of CONNECTOR_KINDS) {
      expect(kind.label.length, kind.key).toBeGreaterThan(0);
      expect(kind.phrase.length, kind.key).toBeGreaterThan(0);
      expect(kind.job, kind.key).toMatch(/\.$/);
      expect(kind.tools.length, kind.key).toBeGreaterThanOrEqual(2);
      expect(new Set(kind.tools.map((tool) => tool.identity)).size, kind.key).toBe(kind.tools.length);
    }
  });

  it("keeps search performance for the site's own numbers, and puts keyword and results data in their own kinds", () => {
    expect(findKind("search-performance")!.tools.map((tool) => tool.identity)).toEqual(["googlesearchconsole", "bingwebmastertools"]);
    expect(findKind("keyword-research")!.tools.map((tool) => tool.identity)).toEqual(["semrush", "ahrefs", "dataforseo", "moz"]);
    expect(findKind("search-results")!.tools.map((tool) => tool.identity)).toEqual(["serpapi", "dataforseo", "serper"]);
  });

  it("finds a kind by key, and the kinds of a tool that is in two", () => {
    expect(findKind("web-analytics")?.label).toBe("Web analytics");
    expect(findKind("no-such-kind")).toBeNull();
    expect(kindsOf("posthog").map((kind) => kind.key)).toEqual(["web-analytics", "product-analytics"]);
    expect(kindsOf("0codekit")).toEqual([]);
  });
});
