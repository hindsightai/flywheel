import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { instanceSettings } from "@hindsightai/db";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig, type Config } from "../../src/config";
import { asAgent, createCompany, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

const contexts: TestContext[] = [];
afterAll(async () => {
  for (const ctx of contexts) await ctx.close();
});

describe("GET /api/v1/instance", () => {
  it("names the version the server runs", async () => {
    const ctx = await createTestContext({ version: "0.3.0" }, { runtime: "manual" });
    contexts.push(ctx);
    const res = await ctx.request("GET", "/api/v1/instance");
    expect(res.status).toBe(200);
    expect((await res.json()).version).toBe("0.3.0");
  });

  it("names the version development when the CLI did not set FLYWHEEL_VERSION", async () => {
    const config = loadConfig({ FLYWHEEL_DATABASE_URL: "postgresql://flywheel:flywheel@localhost:5440/flywheel" });
    expect(config.version).toBe("development");
    const ctx = await createTestContext({ version: config.version }, { runtime: "manual" });
    contexts.push(ctx);
    expect((await (await ctx.request("GET", "/api/v1/instance")).json()).version).toBe("development");
  });
});

describe("the update state", () => {
  const dir = mkdtempSync(join(tmpdir(), "flywheel-release-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function releaseFile(name: string, body: unknown): string {
    const path = join(dir, name);
    writeFileSync(path, typeof body === "string" ? body : JSON.stringify(body));
    return path;
  }
  const notesFile = releaseFile("package.json", { name: "@hindsightai/flywheel", version: "0.3.0", releaseNotes: ["Agents retry a failed run once."] });
  const check = { checkedAt: "2026-11-12T10:00:00.000Z", channel: "latest", current: "0.2.1", latest: "0.3.0", notes: ["One change."] };

  async function context(overrides: Partial<Config>) {
    const ctx = await createTestContext(overrides, { runtime: "manual" });
    contexts.push(ctx);
    return ctx;
  }
  async function info(ctx: TestContext) {
    const res = await ctx.request("GET", "/api/v1/instance");
    expect(res.status).toBe(200);
    return res.json();
  }
  async function acknowledged(ctx: TestContext): Promise<string | null> {
    const [row] = await ctx.db.select({ v: instanceSettings.acknowledgedVersion }).from(instanceSettings);
    return row?.v ?? null;
  }
  async function setAcknowledged(ctx: TestContext, version: string | null) {
    await ctx.services.instance.settings();
    await ctx.db.update(instanceSettings).set({ acknowledgedVersion: version });
  }

  it("names a newer version from release.json, with its notes and the time of the check", async () => {
    const ctx = await context({ version: "0.2.1", releaseFile: releaseFile("newer.json", check) });
    const body = await info(ctx);
    expect(body.update).toEqual({ available: "0.3.0", notes: ["One change."], checkedAt: "2026-11-12T10:00:00.000Z" });
    expect(body.releaseCheck).toEqual({ checkedAt: "2026-11-12T10:00:00.000Z", failedAt: null, problem: null });
  });

  it("says no update when the file is missing, unreadable, or names no newer version", async () => {
    const name = "release-check.json";
    const ctx = await context({ version: "0.2.1", releaseFile: join(dir, name) });
    expect((await info(ctx)).update).toBeNull();
    for (const contents of ["{not json", { ...check, latest: null, notes: null }, { ...check, latest: "0.2.1" }]) {
      releaseFile(name, contents);
      expect((await info(ctx)).update).toBeNull();
    }
    const none = await context({ version: "0.2.1", releaseFile: undefined });
    expect((await info(none)).update).toBeNull();
    expect((await info(none)).releaseCheck).toBeNull();
  });

  it("says when the last check failed, and why", async () => {
    const ctx = await context({ version: "0.2.1", releaseFile: releaseFile("failed.json", { ...check, latest: null, notes: null, checkFailedAt: "2026-11-13T10:00:00.000Z", checkProblem: "no-access" }) });
    expect((await info(ctx)).releaseCheck).toEqual({ checkedAt: "2026-11-12T10:00:00.000Z", failedAt: "2026-11-13T10:00:00.000Z", problem: "no-access" });
    for (const problem of ["no-version", "failed"]) {
      const ctx = await context({ version: "0.2.1", releaseFile: releaseFile(`${problem}.json`, { ...check, checkFailedAt: "2026-11-13T10:00:00.000Z", checkProblem: problem }) });
      expect((await info(ctx)).releaseCheck?.problem).toBe(problem);
    }
    const odd = await context({ version: "0.2.1", releaseFile: releaseFile("odd.json", { ...check, checkFailedAt: "2026-11-13T10:00:00.000Z", checkProblem: "something else" }) });
    expect((await info(odd)).releaseCheck?.problem).toBeNull();
  });

  it("answers with no update state when it cannot be read, so the health check still passes", async () => {
    const ctx = await context({ version: "0.2.1" });
    const versionState = ctx.services.instance.versionState;
    ctx.services.instance.versionState = async () => {
      throw new Error("the database went away");
    };
    try {
      const res = await ctx.request("GET", "/api/v1/instance");
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ version: "0.2.1", update: null, updated: null, releaseCheck: null });
    } finally {
      ctx.services.instance.versionState = versionState;
    }
  });

  // The agent surface refuses an agent key on an operator route before the route runs: 403 operator_only.
  it("refuses an agent key on the acknowledge route", async () => {
    const ctx = await context({ version: "0.3.0" });
    const company = await createCompany(ctx);
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { apiKey: { token: string } };
    const res = await ctx.request("POST", "/api/v1/instance/acknowledge-version", undefined, asAgent(agent.apiKey.token));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("operator_only");
  });

  it("a development server never names an update", async () => {
    const ctx = await context({ version: "development", releaseFile: releaseFile("dev.json", check) });
    const body = await info(ctx);
    expect(body.update).toBeNull();
    expect(body.updated).toBeNull();
  });

  it("names the version that just arrived, with the notes of the running package, until the person acknowledges it", async () => {
    const ctx = await context({ version: "0.3.0", releaseNotesFile: notesFile });
    await setAcknowledged(ctx, "0.2.1");
    expect((await info(ctx)).updated).toEqual({ version: "0.3.0", notes: ["Agents retry a failed run once."] });

    const res = await ctx.request("POST", "/api/v1/instance/acknowledge-version");
    expect(res.status).toBe(204);
    expect(await acknowledged(ctx)).toBe("0.3.0");
    expect((await info(ctx)).updated).toBeNull();
  });

  it("names no notes when the running package has none", async () => {
    const ctx = await context({ version: "0.3.0", releaseNotesFile: undefined });
    await setAcknowledged(ctx, "0.2.1");
    expect((await info(ctx)).updated).toEqual({ version: "0.3.0", notes: [] });
  });

  it("shows nothing when the acknowledged version is the running one, or newer after a rollback", async () => {
    const same = await context({ version: "0.3.0", releaseNotesFile: notesFile });
    await setAcknowledged(same, "0.3.0");
    expect((await info(same)).updated).toBeNull();

    const older = await context({ version: "0.2.1", releaseNotesFile: notesFile });
    await setAcknowledged(older, "0.3.0");
    expect((await info(older)).updated).toBeNull();
  });

  it("on boot sets a missing acknowledged version to the running one, so a new install shows no banner", async () => {
    const ctx = await context({ version: "0.3.0", releaseNotesFile: notesFile });
    await setAcknowledged(ctx, null);
    await ctx.services.instance.recordVersionOnBoot();
    expect(await acknowledged(ctx)).toBe("0.3.0");
    expect((await info(ctx)).updated).toBeNull();
  });

  it("on boot after a rollback sets the acknowledged version back to the running one", async () => {
    const ctx = await context({ version: "0.2.1" });
    await setAcknowledged(ctx, "0.3.0");
    await ctx.services.instance.recordVersionOnBoot();
    expect(await acknowledged(ctx)).toBe("0.2.1");
  });

  it("on boot after an upgrade keeps the old acknowledged version, so the banner shows", async () => {
    const ctx = await context({ version: "0.3.0" });
    await setAcknowledged(ctx, "0.2.1");
    await ctx.services.instance.recordVersionOnBoot();
    expect(await acknowledged(ctx)).toBe("0.2.1");
  });

  it("a development server records no version on boot", async () => {
    const ctx = await context({ version: "development" });
    await setAcknowledged(ctx, null);
    await ctx.services.instance.recordVersionOnBoot();
    expect(await acknowledged(ctx)).toBeNull();
  });
});
