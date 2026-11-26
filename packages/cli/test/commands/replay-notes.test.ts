import { test, after } from "node:test";
import assert from "node:assert/strict";
import { tempHome } from "../helpers";
import { defaultConfig, writeConfig } from "../../src/config";
import { instancePaths } from "../../src/home";
import type { Fetch } from "../../src/upgrade-steps";
import { runReplayNotes } from "../../src/commands/replay-notes";

const { home, cleanup } = tempHome();
after(cleanup);

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const FN = "33333333-3333-4333-8333-333333333333";

function setUp() {
  const paths = instancePaths(home, "default");
  writeConfig(paths, defaultConfig("default"));
  return paths;
}

/** A scripted API: the key is `${method} ${path}`. It keeps each call with its body. */
function fakeApi(table: Record<string, { status: number; body: unknown }>): Fetch & { calls: { key: string; body: unknown }[] } {
  const calls: { key: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    const key = `${init?.method ?? "GET"} ${new URL(url).pathname}`;
    calls.push({ key, body: init?.body ? JSON.parse(init.body) : undefined });
    const entry = table[key] ?? { status: 404, body: { error: { message: "not found" } } };
    return new Response(JSON.stringify(entry.body), { status: entry.status, headers: { "content-type": "application/json" } });
  };
  return Object.assign(fetch, { calls });
}

const replayPath = `/api/v1/companies/${ORG}/business-functions/${FN}/replay-notes`;
const routes = (over: Record<string, { status: number; body: unknown }> = {}) => ({
  "GET /api/v1/companies": { status: 200, body: { items: [{ id: OTHER }, { id: ORG }] } },
  [`GET /api/v1/companies/${ORG}/business-functions/${FN}`]: { status: 200, body: { id: FN } },
  [`GET ${replayPath}`]: { status: 200, body: { notes: 2 } },
  ...over,
});
const item = (over: Record<string, unknown>) => ({ sourceId: "comment:a", at: "2026-11-01T10:00:00.000Z", note: "Never praise Mem0.", outcome: "new", rule: "Never praise a competitor.", stage: null, role: null, check: null, ...over });

test("a dry run finds the organization, says the count first, and sends dryRun true", async () => {
  const lines: string[] = [];
  const api = fakeApi(routes({ [`POST ${replayPath}`]: { status: 200, body: { dryRun: true, notes: 2, items: [item({ stage: "draft" }), item({ sourceId: "comment:b", note: "Fix the typo.", outcome: "none", rule: null })] } } }));
  const result = await runReplayNotes({ functionId: FN, dryRun: true }, { paths: setUp(), fetch: api, say: (line) => lines.push(line) });
  assert.equal(result.notes, 2);
  assert.equal(result.exitCode, undefined);
  // The count comes before the replay, and the replay goes to the loopback address of the instance.
  assert.deepEqual(
    api.calls.map((call) => call.key),
    ["GET /api/v1/companies", `GET /api/v1/companies/${OTHER}/business-functions/${FN}`, `GET /api/v1/companies/${ORG}/business-functions/${FN}`, `GET ${replayPath}`, `POST ${replayPath}`],
  );
  assert.deepEqual(api.calls.at(-1)!.body, { dryRun: true });
  assert.match(lines[0]!, /^2 notes of the person have no outcome\. Each note calls the distiller once/);
  assert.ok(lines.includes("This is a dry run. It writes nothing."));
  assert.ok(lines.includes("  Would make a new rule: Never praise a competitor. (stage draft)"));
  assert.ok(lines.includes("  No rule."));
  assert.equal(lines.at(-1), "Notes: 2. Rules it would make: 1. Repeats: 0. Failed: 0.");
});

test("a run with no note to replay sends no replay", async () => {
  const lines: string[] = [];
  const api = fakeApi(routes({ [`GET ${replayPath}`]: { status: 200, body: { notes: 0 } } }));
  const result = await runReplayNotes({ functionId: FN, dryRun: false }, { paths: setUp(), fetch: api, say: (line) => lines.push(line) });
  assert.equal(result.notes, 0);
  assert.ok(!api.calls.some((call) => call.key.startsWith("POST")));
  assert.match(lines[0]!, /Nothing to replay/);
});

test("a failed note makes the command exit non-zero", async () => {
  const api = fakeApi(routes({ [`POST ${replayPath}`]: { status: 200, body: { dryRun: false, notes: 2, items: [item({}), item({ sourceId: "comment:b", outcome: "failed", rule: null })] } } }));
  const lines: string[] = [];
  const result = await runReplayNotes({ functionId: FN, dryRun: false }, { paths: setUp(), fetch: api, say: (line) => lines.push(line) });
  assert.equal(result.exitCode, 1);
  assert.deepEqual(api.calls.at(-1)!.body, { dryRun: false });
  assert.ok(lines.includes("  New rule: Never praise a competitor."));
});

test("a function that no organization has exits non-zero and replays nothing", async () => {
  const api = fakeApi(routes({ [`GET /api/v1/companies/${ORG}/business-functions/${FN}`]: { status: 404, body: {} } }));
  const lines: string[] = [];
  const result = await runReplayNotes({ functionId: FN, dryRun: true }, { paths: setUp(), fetch: api, say: (line) => lines.push(line) });
  assert.equal(result.exitCode, 1);
  assert.ok(!api.calls.some((call) => call.key.endsWith("/replay-notes")));
  assert.match(lines[0]!, /No organization has a business function/);
});
