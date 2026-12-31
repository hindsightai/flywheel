import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { agents, secretAccessEvents, toolInvocations, toolConnections } from "@hindsightai/db";
import { vi } from "vitest";
import { createLegacyWorkflowContext, createTestContext, type TestContext } from "../support/harness";
import { createTask, finishRun, onlyActionRequest, boundAgent, createCompany, hireAgent, startRun } from "../support/fixtures";
import { openThePlan } from "../support/open-the-plan";
import { setPermission } from "../../src/services/tool-permissions";


const exec = promisify(execFile);
const renderer = fileURLToPath(new URL("../../../../packages/media-toolkit/video-engine/engine/voice.py", import.meta.url));
let served: Awaited<ReturnType<TestContext["listen"]>>;
let ctx: TestContext;
let root: string;
let base: string;
let speechCalls = 0;
let loseReply = false;
const text = "Hi";
const alignment = { characters: ["H", "i"], character_start_times_seconds: [0, 0.1], character_end_times_seconds: [0.1, 0.2] };
const take = { audio_base64: "", alignment };
const server = createServer((req, res) => {
  res.setHeader("Content-Type", "application/json");
  if (req.headers["xi-api-key"] !== "test-only") return void res.writeHead(401).end();
  if (req.method === "GET" && req.url?.startsWith("/v1/user")) return void res.end(JSON.stringify({ user_id: "demo", workspace_id: "studio" }));
  if (req.method === "POST" && req.url?.startsWith("/v1/text-to-speech/voice01/with-timestamps")) {
    speechCalls++;
    if (loseReply) return void res.end("{}");
    return void res.end(JSON.stringify(take));
  }
  res.writeHead(404).end();
});

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "flywheel-narration-"));
  const tone = await exec("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=220:duration=0.5", "-f", "mp3", "-"], { encoding: "buffer" });
  take.audio_base64 = tone.stdout.toString("base64");
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test server");
  base = "http://127.0.0.1:" + address.port;
});
async function startContext(context = createTestContext) {
  ctx = await context({ sharedAssetDir: root });
  await ctx.reset();
  served = await ctx.listen();
}
beforeEach(() => {
  speechCalls = 0;
  loseReply = false;
  const original = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== "https://api.elevenlabs.io") throw new Error("Unexpected outbound request");
    return original(base + url.pathname + url.search, init);
  });
});
afterEach(async () => { vi.unstubAllGlobals(); await served.close(); await ctx.close(); });
afterAll(async () => { server.close(); await rm(root, { recursive: true, force: true }); });

it.each(["catalog", "custom"])("delivers one private take to an authorized %s team, including concurrent retries", async kind => {
  // The plan-first catalog installation has the Editor role. New installations operate through one owner.
  await startContext(kind === "catalog" ? createLegacyWorkflowContext : createTestContext);
  const { id: companyId } = await createCompany(ctx);
  const company = "/api/v1/companies/" + companyId;
  const key = kind === "catalog" ? "run-a-youtube-channel" : "start-from-nothing";
  const made = await ctx.services.solutions.instantiate(companyId, key, {
    name: "Training", want: "Record training narration for instructors.", variables: {}, harness: { kind: "fake", model: null },
  }, { kind: "user", id: ctx.operator.id });
  const functionId = made.businessFunctionId;
  let agentId = made.agentIds[0]!;
  if (kind === "catalog") {
    await openThePlan(ctx, companyId, made, key);
    const [editor] = await ctx.db.select().from(agents).where(and(eq(agents.teamId, made.teamId), eq(agents.solutionRoleKey, "editor")));
    agentId = editor!.id;
  }
  const { token } = await ctx.services.keys.issueForAgent(companyId, agentId, "Render fixture", "standing");
  const other = await hireAgent(ctx, companyId, { name: "Other", role: "engineer" });
  await ctx.request("PATCH", company + "/agents/" + agentId + "/trust", { extraClaims: ["tools:read", "tools:use"] });
  const task = await createTask(ctx, companyId, { title: "Record training narration", businessFunctionId: functionId,
    assignee: { kind: "agent", id: agentId } });
  const connect = await ctx.request("POST", company + "/connectors/elevenlabs/connect", { method: "api_key", values: { apiKey: "test-only" } });
  expect(await connect.json()).toMatchObject({ status: "connected" });
  expect(speechCalls).toBe(0);
  const [conn] = await ctx.db.select().from(toolConnections).where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.name, "ElevenLabs")));
  const permission = (permission: "allow" | "off") => setPermission(ctx.db, { companyId, businessFunctionId: null, connectionId: conn!.id, toolName: "narrate", permission, setBy: {kind:"person",id:null} });
  await permission("allow");
  const run = await startRun(ctx, companyId, agentId, task.id);
  const headers = boundAgent(token, run.id);
  const call = (id: string, line = text, expectedConnectionId = conn!.id) => ctx.request("POST", "/api/v1/agents/me/tools/elevenlabs__narrate/call", {
    arguments: { text: line, voiceId: "voice01", modelId: "eleven_multilingual_v2", voiceSettings: { stability: 0.5 } }, clientRequestId: id, expectedConnectionId,
  }, headers);
  const id = randomUUID();
  expect((await call(id, text, randomUUID())).status).toBe(409);
  expect(speechCalls).toBe(0);
  await Promise.all([call(id), call(id)]);
  const result = await (await call(id)).json();
  expect(result).toMatchObject({status:"ok",result:{downloadPath:expect.any(String), connectionId: conn!.id}});
  expect(JSON.stringify(result)).not.toContain("audio_base64");
  // Recover if the worker published the private take and exited before recording success.
  await ctx.db.update(toolInvocations).set({ status: "executing" }).where(eq(toolInvocations.id, result.invocationId));
  expect(await (await call(id)).json()).toMatchObject({ status: "ok", result: result.result });
  const path = result.result.downloadPath;
  expect(await (await ctx.request("GET",path,undefined,headers)).json()).toEqual(take);
  const excluded = boundAgent(other.apiKey.token, (await startRun(ctx, companyId, other.id, null)).id);
  expect((await ctx.request("GET",path,undefined,excluded)).status).toBe(404);
  expect((await call(id, "Changed")).status).toBe(409);
  expect(speechCalls).toBe(1);
  const project = join(root, kind);
  await mkdir(project);
  await writeFile(join(project, "script.py"), "NAME='training'\nFORMAT='short'\nSCENES=[{'id':'intro','lines':[('hello','Hi')]}]\n");
  for (let build = 0; build < 2; build++) {
    await exec("python3.12", [renderer, project], { env: {
      PATH: process.env.PATH, FLYWHEEL_API_URL: served.url, FLYWHEEL_API_KEY: token,
      FLYWHEEL_RUN_ID: run.id, FLYWHEEL_TASK_ID: task.id, FLYWHEEL_AGENT_ID: agentId,
      NARRATION_BACKEND: "elevenlabs", NARRATION_VOICE_ID: "voice01", NARRATION_MODEL: "eleven_multilingual_v2",
    } });
    const timeline = JSON.parse(await readFile(join(project, "build", "timeline.json"), "utf8"));
    expect(timeline.words).toMatchObject([{ w: "Hi" }]);
    expect(timeline.words[0].end).toBeGreaterThan(timeline.words[0].start);
    expect(speechCalls).toBe(2);
  }
  loseReply = true;
  const lostId = randomUUID();
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(await (await call(lostId)).json()).toMatchObject({status: "failed", message: expect.stringContaining("may have charged")});
    expect(speechCalls).toBe(3);
  }
  await permission("off");
  expect((await (await call(randomUUID())).json()).status).toBe("denied");
  expect(speechCalls).toBe(3);
}, 45_000);

it.each([false, true])("rechecks paid narration when approval outlives its run (revoked=%s)", async revoked => {
  await startContext();
  const { id: companyId } = await createCompany(ctx);
  const company = "/api/v1/companies/" + companyId;
  const { id: agentId, apiKey } = await hireAgent(ctx, companyId, { role: "engineer", name: "Reader" });
  const task = await createTask(ctx, companyId, { title: "Record a reading", assignee: { kind: "agent", id: agentId } });
  const connected = await ctx.request("POST", company + "/connectors/elevenlabs/connect", { method: "api_key", values: { apiKey: "test-only" } });
  expect(await connected.json()).toMatchObject({ status: "connected" });
  const [connection] = await ctx.db.select().from(toolConnections).where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.name, "ElevenLabs")));
  const set = (permission: "ask" | "off") => setPermission(ctx.db, { companyId, businessFunctionId: null, connectionId: connection!.id, toolName: "narrate", permission, setBy: {kind:"person",id:ctx.operator.id} });
  await set("ask");
  const first = await startRun(ctx, companyId, agentId, task.id);
  const body = { arguments: { text, voiceId: "voice01", modelId: "eleven_multilingual_v2" }, clientRequestId: randomUUID() };
  const call = async (runId: string) => (await ctx.request("POST", "/api/v1/agents/me/tools/elevenlabs__narrate/call", body, boundAgent(apiKey.token, runId))).json();
  expect(await call(first.id)).toMatchObject({status:"awaiting_approval"});
  expect(speechCalls).toBe(0);
  const request = await onlyActionRequest(ctx, companyId);
  await finishRun(ctx, first.id);
  if (revoked) await set("off");
  const approved = await ctx.request("POST", company + "/tool-action-requests/" + request.id + "/approve", {});
  expect(approved.status, await approved.clone().text()).toBe(200);
  const resumed = await startRun(ctx, companyId, agentId, task.id);
  const reply = await call(resumed.id);
  expect(reply).toMatchObject({status: revoked ? "denied" : "ok"});
  if (!revoked) expect((await ctx.request("GET", reply.result.downloadPath, undefined, boundAgent(apiKey.token, resumed.id))).status).toBe(200);
  expect(speechCalls).toBe(revoked ? 0 : 1);
  const keyReads = await ctx.db.select({ id: secretAccessEvents.id }).from(secretAccessEvents).where(and(
    eq(secretAccessEvents.connectionId, connection!.id), eq(secretAccessEvents.actorId, agentId), eq(secretAccessEvents.outcome, "resolved"),
  ));
  expect(keyReads).toHaveLength(revoked ? 0 : 1);
}, 30_000);
