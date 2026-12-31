import { z } from "zod";
import type { McpSession, McpToolDescriptor } from "../mcp/client";

const origin = "https://api.elevenlabs.io";
const keyPath = "headers.xi-api-key";
const maxText = 40_000;
const identifier = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
const fraction = z.number().min(0).max(1);
const voiceList = z.strictObject({ search: z.string().max(256).optional(), pageToken: z.string().max(2048).optional() });
const narration = z.strictObject({
  text: z.string().min(1).max(maxText),
  voiceId: identifier,
  modelId: identifier,
  voiceSettings: z.strictObject({
    stability: fraction.optional(), similarity_boost: fraction.optional(), style: fraction.optional(),
    speed: z.number().min(0.7).max(1.2).optional(), use_speaker_boost: z.boolean().optional(),
  }).optional(),
});
export const ELEVENLABS_TOOLS: McpToolDescriptor[] = [
  { name: "list_voices", description: "List a page of voices available to this ElevenLabs account.", inputSchema: z.toJSONSchema(voiceList), annotations: { readOnlyHint: true } },
  { name: "narrate", billable: true, description: "Generate a billable MP3 narration with character timing using the selected voice.", inputSchema: z.toJSONSchema(narration), annotations: { readOnlyHint: false } },
];

export function matchesElevenLabs(applicationKey: string, row: { transport: string; authKind: string; credentialPolicy: string; config: Record<string, unknown> }): boolean {
  return applicationKey === "elevenlabs" && row.transport === "rest_api" && row.authKind === "api_key" &&
    row.credentialPolicy === "shared" && row.config.customMcp !== true && row.config.method === "api_key" && row.config.url === origin + "/v1";
}

const messages = {
  invalid_input: "The ElevenLabs operation received invalid arguments.",
  invalid_key: "ElevenLabs rejected the API key.",
  permission: "The ElevenLabs key lacks permission for this operation.",
  quota: "ElevenLabs reported an account quota or rate limit.",
  voice_unavailable: "ElevenLabs refused the selected voice or model.",
  unavailable: "ElevenLabs did not return a usable response.",
};
export class ElevenLabsError extends Error {
  constructor(readonly kind: keyof typeof messages) { super(messages[kind]); }
}

function providerError(status: number, body: unknown): ElevenLabsError {
  const detail = z.object({ detail: z.object({ code: z.string().optional(), status: z.string().optional() }) }).safeParse(body);
  const reasons = detail.success ? [detail.data.detail.code, detail.data.detail.status] : [];
  if (status === 429) return new ElevenLabsError("quota");
  if (status < 400 || status >= 500) return new ElevenLabsError("unavailable");
  for (const reason of reasons) {
    if (!reason) continue;
    if (["quota_exceeded", "insufficient_credits", "rate_limit_exceeded", "too_many_concurrent_requests"].includes(reason)) return new ElevenLabsError("quota");
    if (["invalid_api_key", "api_key_revoked"].includes(reason)) return new ElevenLabsError("invalid_key");
    if (["missing_permissions", "insufficient_permissions"].includes(reason)) return new ElevenLabsError("permission");
    if (["voice_not_found", "voice_not_allowed", "model_not_found", "voice_not_available", "voice_access_denied", "model_access_denied"].includes(reason)) return new ElevenLabsError("voice_unavailable");
  }
  return new ElevenLabsError("unavailable");
}

async function request(key: string, path: string, fetchImpl: typeof fetch, options: { body?: object; limit: number; timeout: number }): Promise<unknown> {
  if (!key) throw new ElevenLabsError("invalid_key");
  const deadline = AbortSignal.timeout(options.timeout);
  const controller = new AbortController();
  try {
    const response = await fetchImpl(origin + path, {
      method: options.body ? "POST" : "GET",
      headers: { "xi-api-key": key, ...(options.body && { "content-type": "application/json" }) },
      ...(options.body && { body: JSON.stringify(options.body) }),
      redirect: "error", signal: AbortSignal.any([deadline, controller.signal]),
    });
    const limit = response.ok ? options.limit : 16_384;
    if (!response.body || Number(response.headers.get("content-length")) > limit) throw providerError(response.status, null);
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for (; ;) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > limit) throw providerError(response.status, null);
      chunks.push(next.value);
    }
    let body: unknown;
    try { body = JSON.parse(Buffer.concat(chunks, bytes).toString("utf8")); }
    catch { throw providerError(response.status, null); }
    if (!response.ok) throw providerError(response.status, body);
    return body;
  } catch (error) {
    throw error instanceof ElevenLabsError ? error : new ElevenLabsError("unavailable");
  } finally {
    controller.abort();
  }
}

export interface ElevenLabsAccountCheck {
  status: "connected" | "key_rejected" | "account_read_unavailable" | "quota" | "check_unavailable";
  message: string;
}

export async function probeElevenLabs(key: string, fetchImpl = fetch): Promise<ElevenLabsAccountCheck> {
  try {
    const account = await request(key, "/v1/user", fetchImpl, { timeout: 12_000, limit: 128_000 });
    if (!z.object({ user_id: z.string().min(1) }).safeParse(account).success) throw new ElevenLabsError("unavailable");
    return { status: "connected", message: "ElevenLabs confirmed account access." };
  } catch (error) {
    if (error instanceof ElevenLabsError) {
      if (error.kind === "permission") return { status: "account_read_unavailable", message: "The key lacks account-read permission. Narration can still use a known voice ID." };
      if (error.kind === "invalid_key") return { status: "key_rejected", message: error.message };
      if (error.kind === "quota") return { status: "quota", message: error.message };
    }
    return { status: "check_unavailable", message: "The ElevenLabs account check is unavailable." };
  }
}

const page = z.object({
  voices: z.array(z.object({ voice_id: identifier, name: z.string().max(256), labels: z.record(z.string(), z.string()).nullish() })).max(50),
  next_page_token: z.string().max(2048).nullish(),
});
const labelNames = ["accent", "age", "description", "gender", "language", "use_case"];
const time = z.number().nonnegative();
const timedTake = z.object({
  audio_base64: z.string().min(4),
  alignment: z.object({
    characters: z.array(z.string()).min(1).max(maxText),
    character_start_times_seconds: z.array(time).max(maxText),
    character_end_times_seconds: z.array(time).max(maxText),
  }),
});

/** Only the invocation service may publish a receipt for this server-private result. */
export class ElevenLabsTake {
  constructor(readonly data: z.infer<typeof timedTake>) { }
}

/** The requested 44.1 kHz MP3 starts with an MPEG-1 Layer III frame, optionally after an ID3v2 tag. */
function hasAudioFrame(audio: Buffer): boolean {
  let offset = 0;
  if (audio.toString("ascii", 0, 3) === "ID3") {
    if (audio.length < 10) return false;
    let size = 0;
    for (const byte of audio.subarray(6, 10)) {
      if (byte > 127) return false;
      size = size * 128 + byte;
    }
    offset = 10 + size + (audio[3] === 4 && (audio[5]! & 16) !== 0 ? 10 : 0);
  }
  if (offset + 4 > audio.length || audio[offset] !== 0xff || (audio[offset + 1]! & 0xfe) !== 0xfa) return false;
  const rates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const frame = audio[offset + 2]!;
  const kbps = rates[frame >> 4];
  if (!kbps || (frame & 12) !== 0) return false;
  const frameBytes = Math.floor(144_000 * kbps / 44_100) + ((frame >> 1) & 1);
  return offset + frameBytes <= audio.length;
}

function readTake(value: unknown, text: string): ElevenLabsTake {
  const parsed = timedTake.safeParse(value);
  if (!parsed.success) throw new ElevenLabsError("unavailable");
  const { audio_base64, alignment } = parsed.data;
  const { characters, character_start_times_seconds: starts, character_end_times_seconds: ends } = alignment;
  const audio = Buffer.from(audio_base64, "base64");
  if (audio.toString("base64") !== audio_base64 || !hasAudioFrame(audio) ||
    characters.join("") !== text || characters.length !== Array.from(text).length ||
    starts.length !== characters.length || ends.length !== characters.length ||
    characters.some((ch, i) => Array.from(ch).length !== 1 || ends[i]! < starts[i]! ||
      (i > 0 && (starts[i]! < starts[i - 1]! || ends[i]! < ends[i - 1]!)))) throw new ElevenLabsError("unavailable");
  return new ElevenLabsTake(parsed.data);
}

export function elevenLabsSession(credentials: Record<string, string>, fetchImpl = fetch): McpSession {
  const key = credentials[keyPath] ?? "";
  return {
    async listTools() { return ELEVENLABS_TOOLS; },
    ownsDeadline: name => name === "narrate",
    async callTool(name, args) {
      if (name === "list_voices") {
        const parsed = voiceList.safeParse(args);
        if (!parsed.success) throw new ElevenLabsError("invalid_input");
        const query = new URLSearchParams({ page_size: "50" });
        if (parsed.data.search) query.set("search", parsed.data.search);
        if (parsed.data.pageToken) query.set("next_page_token", parsed.data.pageToken);
        const result = page.safeParse(await request(key, "/v2/voices?" + query, fetchImpl, { timeout: 15_000, limit: 2_000_000 }));
        if (!result.success) throw new ElevenLabsError("unavailable");
        return {
          voices: result.data.voices.map(v => ({
            voiceId: v.voice_id, name: v.name,
            labels: Object.fromEntries(Object.entries(v.labels ?? {}).filter(([k, val]) => labelNames.includes(k) && val.length <= 256)),
          })),
          nextPageToken: result.data.next_page_token ?? null,
        };
      }
      if (name !== "narrate") throw new ElevenLabsError("invalid_input");
      const parsed = narration.safeParse(args);
      if (!parsed.success || !parsed.data.text.trim()) throw new ElevenLabsError("invalid_input");
      const { text, voiceId, modelId, voiceSettings } = parsed.data;
      const result = await request(key, "/v1/text-to-speech/" + voiceId + "/with-timestamps?output_format=mp3_44100_128", fetchImpl, {
        body: { text, model_id: modelId, voice_settings: voiceSettings }, timeout: 180_000, limit: 24 * 1024 * 1024,
      });
      return readTake(result, text);
    },
    async close() { },
  };
}
