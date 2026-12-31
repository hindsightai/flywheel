import { createServer } from "node:http";
import { once } from "node:events";
import { afterAll, beforeAll, expect, it } from "vitest";
import { classifyRisk } from "@hindsightai/shared";
import { probeElevenLabs, elevenLabsSession, matchesElevenLabs } from "../../src/services/elevenlabs";

const account = { user_id: "user", email: "private@example.com" };
const take = { audio_base64: Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(413)]).toString("base64"), alignment: { characters: ["A"], character_start_times_seconds: [0], character_end_times_seconds: [0.15] } };
const args = { text: "A", voiceId: "sample", modelId: "eleven_v3", voiceSettings: { stability: 1 } };
const calls: { path: string; method: string; key: unknown; body: string }[] = [];
let status = 200;
let body: unknown;
let origin: string;
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  calls.push({ path: req.url!, method: req.method!, key: req.headers["xi-api-key"], body: Buffer.concat(chunks).toString() });
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
});
beforeAll(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fixture missing port");
  origin = "http://127.0.0.1:" + address.port;
});
afterAll(() => new Promise<void>(resolve => server.close(() => resolve())));
const forward = (url: string | URL | Request, init?: RequestInit) => {
  const target = new URL(String(url));
  expect(target.origin).toBe("https://api.elevenlabs.io");
  expect(init?.redirect).toBe("error");
  expect(init?.signal).toBeInstanceOf(AbortSignal);
  return fetch(origin + target.pathname + target.search, init);
};
const session = () => elevenLabsSession({ "headers.xi-api-key": "test-key" }, forward);

it("discovers local tools and checks account access without MCP or synthesis", async () => {
  body = account;
  const tools = await session().listTools();
  expect(tools.map(tool => [tool.name, classifyRisk(tool)])).toEqual([["list_voices", "read"], ["narrate", "write"]]);
  expect(await probeElevenLabs("test-key", forward)).toMatchObject({ status: "connected" });
  expect(calls).toEqual([{ path: "/v1/user", method: "GET", key: "test-key", body: "" }]);
});

it.each([
  [401, "invalid_api_key", "key_rejected"], [401, "missing_permissions", "account_read_unavailable"],
  [403, "unrecognized", "check_unavailable"], [429, "unknown", "quota"], [500, "invalid_api_key", "check_unavailable"],
] as const)("classifies account response %s %s without exposing provider text", async (code, reason, expected) => {
  status = code; body = { detail: { status: reason, message: "sensitive value" } };
  const result = await probeElevenLabs("test-key", forward);
  expect(result.status).toBe(expected);
  expect(JSON.stringify(result)).not.toContain("sensitive value");
});

it("recognizes a restricted key when the provider also returns a generic authorization code", async () => {
  status = 401;
  body = { detail: { code: "unauthorized", status: "missing_permissions" } };
  expect((await probeElevenLabs("test-key", forward)).status).toBe("account_read_unavailable");
});

it("rejects a malformed success response", async () => {
  body = {}; status = 200;
  expect((await probeElevenLabs("test-key", forward)).status).toBe("check_unavailable");
});

it("uses bounded voice pages and returns only voice metadata", async () => {
  status = 200;
  body = { voices: [{ voice_id: "id", name: "Ada", email: "private", labels: { accent: "Irish" } }], next_page_token: "token" };
  expect(await session().callTool("list_voices", { search: "Ada", pageToken: "a/b" })).toEqual({ voices: [{ voiceId: "id", name: "Ada", labels: { accent: "Irish" } }], nextPageToken: "token" });
  const url = new URL(calls.at(-1)!.path, origin);
  expect(url.pathname).toBe("/v2/voices");
  expect(Object.fromEntries(url.searchParams)).toMatchObject({ search: "Ada", next_page_token: "a/b", page_size: "50" });
});

it("posts the timed speech body once and returns only the original alignment and audio", async () => {
  status = 200; body = { ...take, normalized_alignment: {}, private_value: "private" };
  expect(session().ownsDeadline?.("narrate")).toBe(true);
  expect(await session().callTool("narrate", args)).toMatchObject({ data: take });
  expect(calls.at(-1)).toMatchObject({ path: "/v1/text-to-speech/sample/with-timestamps?output_format=mp3_44100_128", method: "POST", key: "test-key" });
  expect(JSON.parse(calls.at(-1)!.body)).toEqual({ text: "A", model_id: "eleven_v3", voice_settings: { stability: 1 } });
});

it.each([{ voiceId: "../user" }, { voiceSettings: { unexpected: true } }, { text: "" }, { text: "a".repeat(50001) }])("rejects invalid synthesis input before sending it", async (change) => {
  const before = calls.length;
  await expect(session().callTool("narrate", { ...args, ...change })).rejects.toMatchObject({ kind: "invalid_input" });
  expect(calls).toHaveLength(before);
});

it.each([{ audio_base64: "dGhpcyBpcyBub3QgYXVkaW8=" }, { audio_base64: "???" }, { alignment: { ...take.alignment, characters: ["B"] } }, { alignment: { ...take.alignment, character_end_times_seconds: [] } }])("rejects malformed timed speech", async change => {
  status = 200; body = { ...take, ...change };
  await expect(session().callTool("narrate", args)).rejects.toMatchObject({ kind: "unavailable" });
});

it("selects only the direct account by application, transport, method and canonical URL", () => {
  const row = { credentialPolicy: "shared", authKind: "api_key", transport: "rest_api", config: { method: "api_key", url: "https://api.elevenlabs.io/v1" } };
  expect(matchesElevenLabs("elevenlabs", row)).toBe(true);
  expect(matchesElevenLabs("custom", row)).toBe(false);
  expect(matchesElevenLabs("elevenlabs", { ...row, config: { ...row.config, url: "https://other.example/v1" } })).toBe(false);
  expect(matchesElevenLabs("elevenlabs", { ...row, config: { ...row.config, method: "custom" } })).toBe(false);
});

it.each([
  [401, "invalid_api_key", "invalid_key"], [403, "insufficient_permissions", "permission"],
  [403, "voice_access_denied", "voice_unavailable"], [402, "insufficient_credits", "quota"],
  [401, "invalid_authorization_header", "unavailable"],
] as const)("reads current provider error code %s %s", async (code, reason, kind) => {
  status = code;
  body = { detail: { code: reason, message: "sensitive provider context" } };
  await expect(session().callTool("narrate", args)).rejects.toMatchObject({ kind });
});

it("leaves the effect of unrelated operations unchanged when they share the narration verb", () => {
  expect(classifyRisk({ name: "narrate_event_log" })).toBe("read");
});
