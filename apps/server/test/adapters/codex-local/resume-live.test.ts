import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCodexLocalAdapter } from "../../../src/adapters/codex-local";
import { makeContext } from "../../../src/adapters/test-support";
import { ensureAgentWorkDir, ensureHarnessHome } from "../../../src/runtime/workdir";

// Real CLI processes, separate adapters. The loopback model endpoint lets us check exactly
// what the second process recovered, without credentials, outside calls or model variability.
it.skipIf(!process.env.FLYWHEEL_TEST_CODEX_BIN)("resumes a real Codex thread from the worker volume", { timeout: 60_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "flywheel-codex-resume-"));
  const requests: string[] = [];
  const server = createServer(async (req, res) => {
    if (req.method !== "POST" || !req.url?.endsWith("/responses")) {
      res.writeHead(404).end();
      return;
    }
    if (req.headers.authorization !== "Bearer fixture-key") {
      res.writeHead(401).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push(Buffer.concat(chunks).toString());
    const id = `resp_${requests.length}`;
    const item = { id: `msg_${requests.length}`, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "Fixture reply.", annotations: [] }] };
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const event of [
      { type: "response.created", response: { id, status: "in_progress" } },
      { type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
      { type: "response.output_item.done", output_index: 0, item },
      { type: "response.completed", response: { id, status: "completed", output: [item], usage: { input_tokens: 50, output_tokens: 5, total_tokens: 55 } } },
    ]) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    res.end();
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No fixture port");
    const scope = { instanceDir: root, companyId: "acme", agentId: "writer", taskId: "review" };
    const cwd = ensureAgentWorkDir(scope);
    const config = { command: process.env.FLYWHEEL_TEST_CODEX_BIN, sandbox: "read-only", model: "gpt-5", extraArgs: [
      "-c", 'model_provider="fixture"', "-c", 'model_providers.fixture.name="Loopback fixture"',
      "-c", `model_providers.fixture.base_url="http://127.0.0.1:${address.port}/v1"`,
      "-c", 'model_providers.fixture.wire_api="responses"', "-c", "model_providers.fixture.requires_openai_auth=true",
    ] };
    const options = { defaultCwd: cwd, config, env: { HOME: root, CODEX_HOME: ensureHarnessHome(scope), OPENAI_API_KEY: "fixture-key" } };
    const first = makeContext({ ...options, prompt: "Remember the plum orchard." });
    const initial = await createCodexLocalAdapter().execute(first);
    expect(initial.failureCode, first.logs.stderr.join("")).toBeNull();
    expect(initial.sessionId).toBeTruthy();
    const second = makeContext({ ...options, prompt: "What was the location?", session: { id: initial.sessionId!, cwd } });
    const resumed = await createCodexLocalAdapter().execute(second);
    expect(resumed.failureCode, second.logs.stderr.join("")).toBeNull();
    expect(resumed.result).toMatchObject({ resumeAttempted: true, resumeFallback: false });
    expect(resumed.sessionId).toBe(initial.sessionId);
    expect(requests.at(-1)).toContain("plum orchard");
    expect(requests.at(-1)).toContain("What was the location?");
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
