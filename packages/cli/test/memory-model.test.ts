import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultConfig, type ManagedConfig } from "../src/config";
import { hindsightChildEnv } from "../src/hindsight";
import { checkMemoryModel, hindsightBaseUrl, memoryModelProblem, type Fetch, type MemoryModel } from "../src/memory-model";

/** A provider that answers one status and body, and records each request. */
function provider(status: number, body: unknown) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetcher: Fetch = async (url, init) => {
    calls.push({ url, headers: init.headers });
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  return { calls, fetcher };
}

test("Anthropic is asked for its models with the key in a header, and a listed model passes", async () => {
  const p = provider(200, { data: [{ id: "claude-haiku-4-5-20251001" }, { id: "claude-sonnet-4-6" }] });
  const model: MemoryModel = { provider: "anthropic", model: "claude-haiku-4-5-20251001", apiKey: "sk-ant-test" };
  assert.deepEqual(await checkMemoryModel(model, p.fetcher), { ok: true });
  assert.equal(p.calls[0]!.url, "https://api.anthropic.com/v1/models?limit=1000");
  assert.equal(p.calls[0]!.headers["x-api-key"], "sk-ant-test");
});

test("a model that the provider does not list fails, and the sentence gives the models it lists", async () => {
  const p = provider(200, { data: [{ id: "gpt-4o-mini" }] });
  const model: MemoryModel = { provider: "openai", model: "gpt-gone", apiKey: "sk-test" };
  const check = await checkMemoryModel(model, p.fetcher);
  assert.deepEqual(check, { ok: false, reason: "no_model", available: ["gpt-4o-mini"] });
  assert.equal(memoryModelProblem(check, model), "OpenAI does not list the model gpt-gone. It lists: gpt-4o-mini.");
  assert.equal(p.calls[0]!.headers.authorization, "Bearer sk-test");
});

test("a refused key, and Gemini's 400 for a bad key, read as a refused key", async () => {
  const openai: MemoryModel = { provider: "openai", model: "gpt-4o-mini", apiKey: "sk-wrong" };
  assert.deepEqual(await checkMemoryModel(openai, provider(401, {}).fetcher), { ok: false, reason: "refused" });
  const gemini: MemoryModel = { provider: "gemini", model: "gemini-2.5-flash", apiKey: "bad" };
  const p = provider(400, {});
  const check = await checkMemoryModel(gemini, p.fetcher);
  assert.deepEqual(check, { ok: false, reason: "refused" });
  assert.equal(memoryModelProblem(check, gemini), "Gemini refused the API key. Check the key and enter it again.");
  assert.ok(!p.calls[0]!.url.includes("bad"), "the Gemini key goes in a header, not in the address");
  assert.equal(p.calls[0]!.headers["x-goog-api-key"], "bad");
});

test("Gemini lists models as models/<name>, and the check compares the name alone", async () => {
  const p = provider(200, { models: [{ name: "models/gemini-2.5-flash" }] });
  assert.deepEqual(await checkMemoryModel({ provider: "gemini", model: "gemini-2.5-flash", apiKey: "g" }, p.fetcher), { ok: true });
});

test("Ollama is asked at its own address with no key, takes a name without a tag, and says when it has no models", async () => {
  const p = provider(200, { models: [{ name: "llama3.2:latest" }] });
  const model: MemoryModel = { provider: "ollama", model: "llama3.2", baseUrl: "http://10.0.0.5:11434/" };
  assert.deepEqual(await checkMemoryModel(model, p.fetcher), { ok: true });
  assert.equal(p.calls[0]!.url, "http://10.0.0.5:11434/api/tags");
  assert.deepEqual(p.calls[0]!.headers, {});
  const empty = await checkMemoryModel(model, provider(200, { models: [] }).fetcher);
  assert.match(memoryModelProblem(empty, model)!, /has no models\. Pull one with `ollama pull`/);
});

test("an Ollama that does not answer says to start it", async () => {
  const down: Fetch = async () => {
    throw new Error("ECONNREFUSED");
  };
  const model: MemoryModel = { provider: "ollama", model: "llama3.2", baseUrl: "http://127.0.0.1:11434" };
  const check = await checkMemoryModel(model, down);
  assert.equal(memoryModelProblem(check, model), "Nothing answers at http://127.0.0.1:11434. Start Ollama, or check the address.");
});

test("Hindsight gets the chosen model, and Ollama's address with /v1, unless the operator set them", () => {
  assert.equal(hindsightBaseUrl({ provider: "ollama", baseUrl: "http://10.0.0.5:11434/" }), "http://10.0.0.5:11434/v1");
  assert.equal(hindsightBaseUrl({ provider: "anthropic", baseUrl: "http://x" }), undefined);
  const base = defaultConfig("default") as ManagedConfig;
  const ollama: ManagedConfig = { ...base, hindsight: { ...base.hindsight, llmProvider: "ollama", llmModel: "llama3.2", llmBaseUrl: "http://10.0.0.5:11434" } };
  const env = hindsightChildEnv(ollama, { HINDSIGHT_API_LLM_API_KEY: "unused" });
  assert.equal(env.HINDSIGHT_API_LLM_PROVIDER, "ollama");
  assert.equal(env.HINDSIGHT_API_LLM_MODEL, "llama3.2");
  assert.equal(env.HINDSIGHT_API_LLM_BASE_URL, "http://10.0.0.5:11434/v1");
  const anthropic: ManagedConfig = { ...base, hindsight: { ...base.hindsight, llmProvider: "anthropic", llmModel: "claude-haiku-4-5-20251001" } };
  const keyed = hindsightChildEnv(anthropic, { HINDSIGHT_API_LLM_API_KEY: "sk-ant-test", HINDSIGHT_API_LLM_MODEL: "operator-choice", ANTHROPIC_API_KEY: "harness" });
  assert.equal(keyed.HINDSIGHT_API_LLM_API_KEY, "sk-ant-test");
  assert.equal(keyed.HINDSIGHT_API_LLM_MODEL, "operator-choice", "a value set in the environment wins");
  assert.equal(keyed.HINDSIGHT_API_LLM_BASE_URL, undefined);
});
