import { BrowserEgressPut, ProxyUrl } from "../../src/api/browsers";
import { CompanyCreate, CompanyMemory, CompanyPatch, CompanySettings, DEFAULT_DISPOSITION } from "../../src/api/companies";

const DEFAULT_BROWSERS = { maxOpen: 2, pricePerMinuteCents: 0, egress: { kind: "none" } };

describe("CompanyCreate", () => {
  it("applies defaults for description, mission, and settings", () => {
    const c = CompanyCreate.parse({ name: "Acme", slug: "acme" });
    expect(c).toEqual({ name: "Acme", slug: "acme", description: "", mission: "", settings: { disposition: DEFAULT_DISPOSITION, browsers: DEFAULT_BROWSERS } });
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

describe("CompanySettings", () => {
  it("fills the browser settings in for a settings JSON written before browsers had any, so old rows parse like new ones", () => {
    expect(CompanySettings.parse({ disposition: DEFAULT_DISPOSITION })).toEqual({ disposition: DEFAULT_DISPOSITION, browsers: DEFAULT_BROWSERS });
    expect(CompanySettings.parse({ disposition: DEFAULT_DISPOSITION, browsers: {} }).browsers).toEqual(DEFAULT_BROWSERS);
    // A JSON from Task 5, which knew only the cap, gets the price and the egress filled in beside it.
    expect(CompanySettings.parse({ disposition: DEFAULT_DISPOSITION, browsers: { maxOpen: 0 } }).browsers).toEqual({ ...DEFAULT_BROWSERS, maxOpen: 0 });
  });

  it("keeps the cap a whole number from 0 to 50 and the price a whole number of cents up to a hundred dollars", () => {
    for (const maxOpen of [-1, 51, 1.5]) expect(CompanySettings.safeParse({ disposition: DEFAULT_DISPOSITION, browsers: { maxOpen } }).success, String(maxOpen)).toBe(false);
    for (const pricePerMinuteCents of [-1, 10_001, 0.5]) expect(CompanySettings.safeParse({ disposition: DEFAULT_DISPOSITION, browsers: { pricePerMinuteCents } }).success, String(pricePerMinuteCents)).toBe(false);
    expect(CompanySettings.parse({ disposition: DEFAULT_DISPOSITION, browsers: { pricePerMinuteCents: 10_000 } }).browsers.pricePerMinuteCents).toBe(10_000);
  });

  it("knows two kinds of egress and never carries the proxy's address", () => {
    expect(CompanySettings.parse({ disposition: DEFAULT_DISPOSITION, browsers: { egress: { kind: "proxy" } } }).browsers.egress).toEqual({ kind: "proxy" });
    expect(CompanySettings.safeParse({ disposition: DEFAULT_DISPOSITION, browsers: { egress: { kind: "proxy", proxyUrl: "http://gateway:3128" } } }).success).toBe(true);
    // Unknown keys are stripped rather than kept: a URL that reached the JSON would be answered to every reader.
    expect(CompanySettings.parse({ disposition: DEFAULT_DISPOSITION, browsers: { egress: { kind: "proxy", proxyUrl: "http://gateway:3128" } } }).browsers.egress).toEqual({ kind: "proxy" });
    expect(CompanySettings.safeParse({ disposition: DEFAULT_DISPOSITION, browsers: { egress: { kind: "vpn" } } }).success).toBe(false);
  });
});

describe("ProxyUrl and BrowserEgressPut", () => {
  it("takes http, https and socks5 with or without credentials and a port, and nothing else", () => {
    for (const ok of ["http://gateway.example.net:3128", "https://gateway.example.net", "socks5://user:pass@10.0.0.5:1080", "http://proxy-user:proxy-pass@egress.example.net:8080", "http://gateway.example.net:3128/"]) expect(ProxyUrl.safeParse(ok).success, ok).toBe(true);
    for (const bad of ["gateway.example.net:3128", "ftp://gateway.example.net", "socks4://gateway.example.net", "http://", "http://gateway.example.net/path", "http://gateway.example.net?x=1", "", "not a url"]) expect(ProxyUrl.safeParse(bad).success, bad).toBe(false);
  });

  it("refuses what the shape allows but the URL parser does not, so a launch never meets an address it cannot read", () => {
    for (const bad of ["http://host:99999", "http://user:p#x@host", "http://host%20x", "http://user:p@ss@host"]) expect(ProxyUrl.safeParse(bad).success, bad).toBe(false);
    // Percent-encoded credentials are how a password with an @ in it is written, and they parse.
    expect(ProxyUrl.parse("http://user:pa%40ss@gateway.example.net:3128")).toBe("http://user:pa%40ss@gateway.example.net:3128");
    expect(BrowserEgressPut.parse({ proxyUrl: null })).toEqual({ proxyUrl: null });
    expect(BrowserEgressPut.parse({ proxyUrl: " http://gateway.example.net:3128 " })).toEqual({ proxyUrl: "http://gateway.example.net:3128" });
    expect(BrowserEgressPut.safeParse({}).success).toBe(false);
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
      bankIds: ["hos-acme-video"],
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

describe("CompanyCreate defaults", () => {
  it("gives each parse its own disposition object so handlers cannot mutate the shared default", () => {
    const a = CompanyCreate.parse({ name: "Acme", slug: "acme" });
    const b = CompanyCreate.parse({ name: "Acme", slug: "acme" });
    expect(a.settings.disposition).toEqual(DEFAULT_DISPOSITION);
    expect(a.settings.disposition).not.toBe(b.settings.disposition);
    expect(Object.isFrozen(DEFAULT_DISPOSITION)).toBe(true);
  });
});
