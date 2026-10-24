import { after, test } from "node:test";
import assert from "node:assert/strict";
import { tempHome } from "../../test/helpers";
import { resolveTestDrive, runTestDrive } from "./test-drive";

const { home, cleanup } = tempHome();
after(cleanup);

test("resolveTestDrive uses a fresh data dir, defaults, and the best detected harness", () => {
  const r = resolveTestDrive({ companyName: undefined, ceoName: undefined, harness: undefined, dataDir: undefined }, { recommended: "codex_local" });
  assert.equal(r.companyName, "Test Company");
  assert.equal(r.ceoName, "CEO");
  assert.equal(r.harness, "codex_local");
  assert.match(r.dataDir, /hindsight-os-test-drive-/);
});

test("resolveTestDrive fails clearly with no harness and no explicit choice", () => {
  assert.throws(() => resolveTestDrive({ companyName: undefined, ceoName: undefined, harness: undefined, dataDir: undefined }, { recommended: null }), /No coding agent/);
});

test("runTestDrive onboards with defaults, creates the company and its Chief of Staff through the API, and opens the company", async () => {
  const calls: string[] = [];
  const api = async (method: string, path: string, body?: unknown) => {
    calls.push(`${method} ${path}`);
    if (path === "/api/v1/companies" && method === "GET") return { items: [] };
    if (path === "/api/v1/companies") return { id: "c1", slug: "test-company", name: (body as { name: string }).name };
    if (path === "/api/v1/instance/harnesses?companyId=c1") return { items: [{ kind: "fake", status: "ready", adapter: true }], recommended: "fake" };
    if (path === "/api/v1/companies/c1/onboarding") return { changed: true, chief: { name: "Chief" }, conversationTaskId: "t1" };
    throw new Error(`unexpected ${method} ${path}`);
  };
  const opened: string[] = [];
  await runTestDrive(
    { companyName: undefined, ceoName: undefined, harness: "fake", dataDir: home, browser: true },
    {
      onboard: async () => {},
      start: async () => ({ webUrl: "http://127.0.0.1:3299" }),
      api,
      openBrowser: async (url) => {
        opened.push(url);
        return true;
      },
      say: () => {},
    },
  );
  assert.deepEqual(calls, ["GET /api/v1/companies", "POST /api/v1/companies", "GET /api/v1/instance/harnesses?companyId=c1", "POST /api/v1/companies/c1/onboarding"]);
  assert.deepEqual(opened, ["http://127.0.0.1:3299/c/test-company/overview"]);
});

test("runTestDrive reuses the company a repeated run already made and opens it", async () => {
  const calls: string[] = [];
  const opened: string[] = [];
  await runTestDrive(
    { companyName: undefined, ceoName: undefined, harness: "fake", dataDir: home, browser: true },
    {
      onboard: async () => {},
      start: async () => ({ webUrl: "http://127.0.0.1:3299" }),
      api: async (method, path) => {
        calls.push(`${method} ${path}`);
        return { items: [{ slug: "test-company" }] };
      },
      openBrowser: async (url) => {
        opened.push(url);
        return true;
      },
      say: () => {},
    },
  );
  assert.deepEqual(calls, ["GET /api/v1/companies"]);
  assert.deepEqual(opened, ["http://127.0.0.1:3299/c/test-company/overview"]);
});

test("runTestDrive stops before onboarding when the chosen harness cannot run an agent", async () => {
  await assert.rejects(
    () =>
      runTestDrive(
        { companyName: undefined, ceoName: undefined, harness: "claude_local", dataDir: home, browser: false },
        {
          onboard: async () => {},
          start: async () => ({ webUrl: "http://127.0.0.1:3299" }),
          api: async (method, path) => {
            if (path === "/api/v1/companies" && method === "GET") return { items: [] };
            if (path === "/api/v1/companies") return { id: "c1", slug: "test-company" };
            if (path.startsWith("/api/v1/instance/harnesses")) return { items: [{ kind: "claude_local", status: "needs_login", adapter: true }], recommended: null };
            throw new Error(`unexpected ${method} ${path}`);
          },
          openBrowser: async () => true,
          say: () => {},
        },
      ),
    /not signed in[\s\S]*hindsight-os doctor/,
  );
});
