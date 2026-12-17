import { describe, expect, it } from "vitest";
import { ManifestError, parseManifest } from "../src/manifest.ts";

const base = { id: "acme.hello", apiVersion: 1, version: "1.0.0", displayName: "Hello", entrypoints: { worker: "./dist/worker.js" } };

describe("a plugin manifest", () => {
  it("needs only an id, a version, a name and a worker", () => {
    const manifest = parseManifest(base);
    expect(manifest).toMatchObject({ id: "acme.hello", capabilities: [], config: [], jobs: [], webhooks: [], tools: [], ui: [], migrations: [] });
  });

  /** One test per failing field: the validator is the specification, and each refusal is a sentence an author reads. */
  describe("refuses, naming the field", () => {
    const refuses = (raw: unknown, field: string, pattern: RegExp) => {
      let caught: unknown;
      try {
        parseManifest(raw);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ManifestError);
      expect((caught as ManifestError).field).toBe(field);
      expect((caught as ManifestError).message).toMatch(pattern);
    };
    it("an id that is not vendor.name", () => refuses({ ...base, id: "hello" }, "id", /vendor\.name/));
    it("a version that is not semver", () => refuses({ ...base, version: "1" }, "version", /semver/));
    it("an api version this host does not speak", () => refuses({ ...base, apiVersion: 2 }, "apiVersion", /./));
    it("a capability nobody defined", () => refuses({ ...base, capabilities: ["fs:everything"] }, "capabilities.0", /./));
    it("a field nobody defined", () => refuses({ ...base, colour: "blue" }, "manifest", /unknown field colour/));
    it("a secret config field with a default", () => refuses({ ...base, config: [{ key: "token", label: "Token", kind: "secret", default: "x" }] }, "config.0.default", /cannot have a default/));
    it("a secret config field at instance scope", () => refuses({ ...base, config: [{ key: "token", label: "Token", kind: "secret" }] }, "config.0.perCompany", /per company/));
    it("a select config field with no options", () => refuses({ ...base, config: [{ key: "mode", label: "Mode", kind: "select" }] }, "config.0.options", /needs options/));
    it("two jobs with one key", () => refuses({ ...base, jobs: [{ key: "sync", displayName: "Sync" }, { key: "sync", displayName: "Again" }] }, "jobs.1.key", /duplicate key sync/));
    it("a ui contribution with no ui entrypoint", () => refuses({ ...base, ui: [{ kind: "page", key: "home", displayName: "Home", entry: "index.html" }] }, "entrypoints.ui", /need a ui entrypoint/));
    it("a ui entry that is not an html file under the ui directory", () => refuses({ ...base, entrypoints: { worker: "w.js", ui: "ui" }, ui: [{ kind: "page", key: "home", displayName: "Home", entry: "/etc/passwd" }] }, "ui.0.entry", /html file under the ui directory/));
    it("migrations without the schema capability", () => refuses({ ...base, migrations: [{ key: "init", sql: "create table t()" }] }, "capabilities", /db:own-schema/));
    it("a tool with no description", () => refuses({ ...base, tools: [{ key: "do", displayName: "Do", description: "" }] }, "tools.0.description", /./));
    it("a job scheduled faster than a minute", () => refuses({ ...base, jobs: [{ key: "sync", displayName: "Sync", schedule: { kind: "interval", everyMinutes: 0 } }] }, "jobs.0.schedule.everyMinutes", /./));
  });

  it("takes a full manifest", () => {
    const manifest = parseManifest({
      ...base,
      capabilities: ["db:own-schema", "state:read-write", "secrets:resolve"],
      entrypoints: { worker: "./dist/worker.js", ui: "./dist/ui" },
      config: [{ key: "token", label: "API token", kind: "secret", required: true, perCompany: true }, { key: "mode", label: "Mode", kind: "select", options: ["fast", "careful"], default: "careful" }],
      jobs: [{ key: "sync", displayName: "Sync", schedule: { kind: "interval", everyMinutes: 60 } }],
      webhooks: [{ key: "inbound", displayName: "Inbound" }],
      tools: [{ key: "lookup", displayName: "Look up", description: "Finds a thing.", riskLevel: "read" }],
      ui: [{ kind: "page", key: "home", displayName: "Home", entry: "index.html", nav: "company" }],
      migrations: [{ key: "init", sql: "create table things (id text primary key)" }],
    });
    expect(manifest.config[0]).toMatchObject({ kind: "secret", required: true });
    expect(manifest.jobs[0]?.scope).toBe("company");
    expect(manifest.tools[0]?.riskLevel).toBe("read");
  });
});
