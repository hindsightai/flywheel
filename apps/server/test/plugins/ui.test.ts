import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { PLUGIN_UI_CSP, pluginUiRoutes, resolveInside } from "../../src/plugins/ui";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "flywheel-plugin-ui-"));
  const uiDir = join(root, "plugin", "ui");
  mkdirSync(join(uiDir, "assets"), { recursive: true });
  writeFileSync(join(uiDir, "index.html"), "<!doctype html><h1>Hello</h1>");
  writeFileSync(join(uiDir, "assets", "app.js"), "console.log('app')");
  writeFileSync(join(root, "secret.txt"), "the instance's secret");
  symlinkSync(join(root, "secret.txt"), join(uiDir, "link-out.txt"));
  const app = new Hono().route("/", pluginUiRoutes({ uiDirFor: async (key) => (key === "acme.hello" ? uiDir : null) }));
  return { root, uiDir, app };
}

/** Isolation rule 2, half one: every spelling of "outside" resolves to nothing. */
describe("resolving a path inside the ui directory", () => {
  const uiDir = "/srv/plugins/acme.hello/ui";
  it("keeps ordinary paths", () => {
    expect(resolveInside(uiDir, "index.html")).toBe(`${uiDir}/index.html`);
    expect(resolveInside(uiDir, "assets/app.js")).toBe(`${uiDir}/assets/app.js`);
    expect(resolveInside(uiDir, "/index.html")).toBe(`${uiDir}/index.html`);
    // A leading slash is not a way out: it is stripped, so an "absolute" path is the plugin's own file of that name.
    expect(resolveInside(uiDir, "/etc/passwd")).toBe(`${uiDir}/etc/passwd`);
  });
  it("refuses every way out", () => {
    for (const bad of ["../manifest.json", "assets/../../secret.txt", "%2e%2e/secret.txt", "..%2fsecret.txt", "a\0b.html", "%ZZ"]) {
      expect(resolveInside(uiDir, bad), bad).toBeNull();
    }
  });
});

describe("serving a plugin's ui", () => {
  it("serves a file from the directory with the policy on it", async () => {
    const { app } = fixture();
    const res = await app.request("/_plugins/acme.hello/ui/index.html");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Hello");
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("content-security-policy")).toBe(PLUGIN_UI_CSP);
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(res.headers.get("content-security-policy")).not.toContain("unsafe-eval");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("serves index.html for the directory itself and typed assets under it", async () => {
    const { app } = fixture();
    expect((await app.request("/_plugins/acme.hello/ui/")).status).toBe(200);
    const js = await app.request("/_plugins/acme.hello/ui/assets/app.js");
    expect(js.headers.get("content-type")).toContain("text/javascript");
  });

  /** Half two: traversal, a symlink out, and an unknown plugin all read as nothing, with the same answer. */
  it("answers a traversal, a symlink out of the directory, and an unknown plugin with the same 404", async () => {
    const { app } = fixture();
    const traversal = await app.request("/_plugins/acme.hello/ui/..%2F..%2Fsecret.txt");
    const symlink = await app.request("/_plugins/acme.hello/ui/link-out.txt");
    const unknown = await app.request("/_plugins/nobody.here/ui/index.html");
    const missing = await app.request("/_plugins/acme.hello/ui/nope.html");
    for (const res of [traversal, symlink, unknown, missing]) expect(res.status).toBe(404);
    for (const res of [traversal, symlink]) expect(await res.text()).not.toContain("secret");
  });
});
