// Piped via stdin into each disposable worker. Only localhost receives model requests.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { promisify } from "node:util";

const base = process.env.FLYWHEEL_INSTANCE_DIR;
assert.ok(base?.startsWith("/"));
const previous = process.argv[2], session = process.argv[3];
if (previous) assert.ok(/^flywheel-proof-resume-[a-zA-Z0-9]{6}$/.test(previous) && /^[a-f0-9-]{36}$/.test(session));
const root = previous ? join(base, previous) : await mkdtemp(join(base, "flywheel-proof-resume-"));
const cwd = join(root, "workspaces", "verification", "task");
const home = join(root, "harness-state", "verification", "agent", "task");
await mkdir(cwd, { recursive: true, mode: 0o700 });
await mkdir(home, { recursive: true, mode: 0o700 });
let last = "";
const fixture = createServer(async (req, res) => {
  if (req.method !== "POST" || !req.url?.endsWith("/responses")) return void res.writeHead(404).end();
  const chunks = [];
  for await (const data of req) chunks.push(data);
  last = Buffer.concat(chunks).toString();
  const id = "resp_fixture", item = { id: "msg_fixture", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "Fixture reply.", annotations: [] }] };
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const event of [
    { type: "response.created", response: { id, status: "in_progress" } },
    { type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id, status: "completed", output: [item], usage: { input_tokens: 40, output_tokens: 5, total_tokens: 45 } } },
  ]) res.write("event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n");
  res.end();
});
await new Promise(resolve => fixture.listen(0, "127.0.0.1", resolve));
let keep = false;
try {
  const args = ["exec", "--json", "--skip-git-repo-check", "--ignore-user-config", "-C", cwd, "-s", "read-only", "-m", "gpt-5",
    "-c", 'approval_policy="never"', "-c", 'model_provider="fixture"', "-c", 'model_providers.fixture.name="Verification"',
    "-c", 'model_providers.fixture.wire_api="responses"', "-c", 'model_providers.fixture.base_url="http://127.0.0.1:' + fixture.address().port + '/v1"'];
  if (session) args.push("resume", session);
  args.push("-");
  const completion = promisify(execFile)("codex", args, {
    timeout: 60_000, cwd, env: { PATH: process.env.PATH, HOME: root, CODEX_HOME: home, OPENAI_API_KEY: "fixture-key" },
  });
  completion.child.stdin.end(session ? "Recall the original location." : "Remember the plum orchard.");
  const { stdout } = await completion;
  const messages = stdout.trim().split("\n").map(s => JSON.parse(s));
  const thread = messages.find(m => m.type === "thread.started")?.thread_id;
  assert.ok(thread && messages.some(m => m.type === "turn.completed"), "CLI did not complete a real turn");
  assert.ok(last.includes("plum orchard"), "The original turn did not reach the model fixture");
  if (session) {
    assert.equal(thread, session);
    assert.ok(last.includes("Recall the original location."));
  }
  keep = !session;
  console.log(JSON.stringify({ root: root.slice(base.length + 1), thread }));
} finally {
  fixture.closeAllConnections();
  await new Promise(resolve => fixture.close(resolve));
  if (!keep) await rm(root, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 });
}
