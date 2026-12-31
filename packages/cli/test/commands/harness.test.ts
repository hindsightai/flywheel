import test from "node:test";
import assert from "node:assert/strict";
import { updateHarness } from "../../src/commands/harness";
import type { Fetch } from "../../src/upgrade-steps";

const installed = { kind: "codex_local", label: "Codex", runtimeId: "local", binary: "codex",
  status: "ready", path: "/local/bin/codex", version: "1.0.0", account: null, adapter: true,
  releaseCheck: { checkedAt: null, succeededAt: null, source: "npm (latest)", state: "available", checking: false },
  install: null, apiKeyEnv: null, models: [], defaultModel: null, fields: [] };

test("updates the verified local installation before requesting model discovery", async () => {
  const events: string[] = [];
  const request: Fetch = async (url, init) => {
    if (init?.method === "POST") { events.push(new URL(url).search); return Response.json({ workers: 1 }); }
    return Response.json({ items: [installed], recommended: null });
  };
  await updateHarness("codex", "http://localhost", request, async input => {
    assert.equal(input.path, installed.path);
    input.onInstaller?.({ file: "npm", args: ["install", "@openai/codex@2.0.0"] });
    return { state: "available", source: installed.releaseCheck.source, availableVersion: "2.0.0" };
  }, async (file, args) => {
    events.push([file, ...args].join(" "));
    return { code: 0, stdout: "", stderr: "" };
  });
  assert.deepEqual(events, ["npm install @openai/codex@2.0.0", "?kind=codex_local"]);
});

test("leaves an image deployment to its deployment instructions", async () => {
  const request: Fetch = async () => Response.json({ items: [installed], recommended: null });
  await assert.rejects(updateHarness("codex", "http://localhost", request, async () => ({
    state: "available", source: "Flywheel image manifest", instructions: "Deploy the new image.",
  }), async () => { throw Error("unexpected install"); }), /Deploy the new image/);
});
