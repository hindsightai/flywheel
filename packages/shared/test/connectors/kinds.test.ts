import catalogue from "../../src/connectors/catalogue.json" with { type: "json" };
import { CONNECTOR_KIND_KEYS, CONNECTOR_KINDS, findKind, kindsOf } from "../../src/connectors/kinds";

const identities = new Set((catalogue as { connectors: { identity: string }[] }).connectors.map((entry) => entry.identity));

describe("the connector kinds", () => {
  it("lists the 26 kinds, in order", () => {
    expect(CONNECTOR_KINDS.map((kind) => kind.key)).toEqual([...CONNECTOR_KIND_KEYS]);
    expect(CONNECTOR_KIND_KEYS).toHaveLength(26);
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

  it("names a recommended tool only from the kind's own tools", () => {
    for (const kind of CONNECTOR_KINDS) if (kind.recommended) expect(kind.tools.map((tool) => tool.identity), kind.key).toContain(kind.recommended);
  });

  it("gives narration a free voice on this machine first, and four paid voices with ElevenLabs recommended", () => {
    const voice = findKind("voice")!;
    expect(voice.label).toBe("Narration voice");
    expect(voice.onThisMachine).toEqual({ name: "Kokoro voice on this machine", command: "flywheel-say", job: "Reads a script aloud at no cost. The media install puts it on this machine, and it needs no account." });
    expect(voice.tools.map((tool) => tool.identity)).toEqual(["elevenlabs", "gemini", "openai", "googlecloudtexttospeech"]);
    expect(voice.recommended).toBe("elevenlabs");
  });

  it("gives each paid voice a way to connect with a key", () => {
    const byIdentity = new Map((catalogue as { connectors: { identity: string; methods: { auth: string }[] }[] }).connectors.map((entry) => [entry.identity, entry]));
    for (const tool of findKind("voice")!.tools) expect(byIdentity.get(tool.identity)!.methods.map((method) => method.auth), tool.identity).toContain("api_key");
  });
});
