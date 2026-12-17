import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { tempHome } from "../helpers";
import { defaultConfig, HINDSIGHT_CLOUD_URL, readConfig, readEnvFile, writeConfig, type InstanceConfig } from "../../src/config";
import { instancePaths } from "../../src/home";
import { runConfigure, type ConfigureDeps } from "../../src/commands/configure";

const { home, cleanup } = tempHome();
after(cleanup);

/** An instance with a config.json and an .env, and deps that touch no network, no port and no terminal. */
function instance(id: string, hindsight: InstanceConfig["hindsight"], env = "") {
  const paths = instancePaths(home, id);
  writeConfig(paths, { ...defaultConfig(id), hindsight });
  writeFileSync(paths.envFile, env);
  const said: string[] = [];
  const probed: string[] = [];
  const checked: string[] = [];
  const deps = (o: Partial<ConfigureDeps> = {}): ConfigureDeps => ({
    paths,
    healthy: async () => true,
    access: async (url, apiKey) => {
      probed.push(`${url} ${apiKey ?? "no key"}`);
      return { ok: true };
    },
    isPortFree: async () => true,
    checkModel: async (m) => {
      checked.push(`${m.provider} ${m.model} ${m.baseUrl ?? "-"} ${m.apiKey ?? "no key"}`);
      return { ok: true };
    },
    interactive: false,
    running: () => false,
    serviceInstalled: async () => false,
    say: (line) => said.push(line),
    ...o,
  });
  return { paths, said, probed, checked, deps, config: () => readConfig(paths)!, env: () => readEnvFile(paths.envFile) };
}

test("configure --memory cloud writes an external block with the Cloud address and keeps the key in the instance .env", async () => {
  const i = instance("to-cloud", defaultConfig("to-cloud").hindsight, "FLYWHEEL_LOG_LEVEL=debug\n");
  const result = await runConfigure({ memory: "cloud", env: { FLYWHEEL_HINDSIGHT_API_KEY: "hsk_test" } }, i.deps());
  assert.deepEqual(result, { changed: true });
  assert.deepEqual(i.config().hindsight, { mode: "external", url: HINDSIGHT_CLOUD_URL });
  assert.deepEqual(i.env(), { FLYWHEEL_LOG_LEVEL: "debug", FLYWHEEL_HINDSIGHT_API_KEY: "hsk_test" });
  assert.deepEqual(i.probed, [`${HINDSIGHT_CLOUD_URL} hsk_test`], "the key is checked against Hindsight Cloud");
  assert.ok(i.said.includes("Memory service: Hindsight Cloud. It was Embedded Hindsight, on this computer at :8888."), i.said.join("\n"));
  assert.ok(i.said.some((l) => l.includes("does not copy it to the new one")));
});

test("configure --memory cloud with no key and no terminal writes nothing and says where the key goes", async () => {
  const i = instance("cloud-no-key", defaultConfig("cloud-no-key").hindsight);
  const before = readFileSync(i.paths.config, "utf8");
  const result = await runConfigure({ memory: "cloud", env: {} }, i.deps());
  assert.equal(result.exitCode, 1);
  assert.equal(readFileSync(i.paths.config, "utf8"), before);
  assert.ok(i.said.some((l) => l.includes("FLYWHEEL_HINDSIGHT_API_KEY")));
});

test("configure --memory external with an address that does not answer writes nothing and says why", async () => {
  const i = instance("external-down", defaultConfig("external-down").hindsight, "FLYWHEEL_LOG_LEVEL=debug\n");
  const before = readFileSync(i.paths.config, "utf8");
  const result = await runConfigure({ memory: "external", memoryUrl: "https://hindsight.example.com", memoryApiKey: "secret", env: {} }, i.deps({ access: async () => ({ ok: false, reason: "unreachable" }) }));
  assert.deepEqual(result, { changed: false, exitCode: 1 });
  assert.equal(readFileSync(i.paths.config, "utf8"), before);
  assert.deepEqual(i.env(), { FLYWHEEL_LOG_LEVEL: "debug" });
  assert.ok(i.said.some((l) => l.includes("Nothing answers at https://hindsight.example.com.")), i.said.join("\n"));
});

test("configure --memory cloud with a key that Hindsight Cloud refuses writes nothing and says so", async () => {
  const i = instance("cloud-bad-key", defaultConfig("cloud-bad-key").hindsight, "FLYWHEEL_LOG_LEVEL=debug\n");
  const before = readFileSync(i.paths.config, "utf8");
  const result = await runConfigure({ memory: "cloud", env: { FLYWHEEL_HINDSIGHT_API_KEY: "hsk_wrong" } }, i.deps({ access: async () => ({ ok: false, reason: "refused" }) }));
  assert.deepEqual(result, { changed: false, exitCode: 1 });
  assert.equal(readFileSync(i.paths.config, "utf8"), before);
  assert.deepEqual(i.env(), { FLYWHEEL_LOG_LEVEL: "debug" });
  assert.ok(i.said.some((l) => l.includes("Hindsight Cloud refused the API key. Check the key and enter it again. Nothing changed.")), i.said.join("\n"));
});

test("configure --memory external with no key for a Hindsight that needs one writes nothing and says it needs a key", async () => {
  const i = instance("external-needs-key", defaultConfig("external-needs-key").hindsight);
  const before = readFileSync(i.paths.config, "utf8");
  const result = await runConfigure({ memory: "external", memoryUrl: "https://hindsight.example.com", env: {} }, i.deps({ access: async () => ({ ok: false, reason: "refused" }) }));
  assert.equal(result.exitCode, 1);
  assert.equal(readFileSync(i.paths.config, "utf8"), before);
  assert.ok(i.said.some((l) => l.includes("Your Hindsight at https://hindsight.example.com needs an API key. Nothing changed.")), i.said.join("\n"));
});

test("configure --memory embedded from Hindsight Cloud writes a managed block with the chosen model, and swaps the keys", async () => {
  const i = instance("from-cloud", { mode: "external", url: HINDSIGHT_CLOUD_URL }, "FLYWHEEL_HINDSIGHT_API_KEY=hsk_test\nFLYWHEEL_LOG_LEVEL=debug\n");
  const result = await runConfigure(
    { memory: "embedded", memoryLlmProvider: "anthropic", env: { HINDSIGHT_API_LLM_API_KEY: "sk-ant-test" } },
    i.deps({ isPortFree: async (port) => port !== 8888 && port !== 54331 }),
  );
  assert.deepEqual(result, { changed: true });
  const hindsight = i.config().hindsight;
  assert.equal(hindsight.mode, "managed");
  assert.equal(hindsight.mode === "managed" && hindsight.port, 8889);
  assert.equal(hindsight.mode === "managed" && hindsight.pg0Port, 54332, "the first free port above the control plane's database");
  assert.equal(hindsight.mode === "managed" && hindsight.llmProvider, "anthropic");
  assert.equal(hindsight.mode === "managed" && hindsight.llmModel, "claude-haiku-5-5", "the default model of the provider");
  assert.equal(hindsight.mode === "managed" && hindsight.package, defaultConfig("from-cloud").hindsight.package);
  assert.deepEqual(i.env(), { FLYWHEEL_LOG_LEVEL: "debug", HINDSIGHT_API_LLM_API_KEY: "sk-ant-test" });
  assert.deepEqual(i.probed, [], "a memory service on this computer is not probed before it exists");
  assert.deepEqual(i.checked, ["anthropic claude-haiku-5-5 - sk-ant-test"], "the key and the model are checked with the provider");
  assert.ok(i.said.some((l) => l.startsWith("Removed FLYWHEEL_HINDSIGHT_API_KEY")));
});

test("configure with the memory service already in config.json changes nothing", async () => {
  const cloud = instance("same-cloud", { mode: "external", url: HINDSIGHT_CLOUD_URL }, "FLYWHEEL_HINDSIGHT_API_KEY=hsk_test\n");
  const embedded = instance(
    "same-embedded",
    { ...defaultConfig("same-embedded").hindsight, llmProvider: "anthropic", llmModel: "claude-haiku-4-5-20251001" } as InstanceConfig["hindsight"],
    "HINDSIGHT_API_LLM_API_KEY=sk-ant-test\n",
  );
  const before = [readFileSync(cloud.paths.config, "utf8"), readFileSync(embedded.paths.config, "utf8")];
  assert.deepEqual(await runConfigure({ memory: "cloud", env: { FLYWHEEL_HINDSIGHT_API_KEY: "hsk_test" } }, cloud.deps()), { changed: false });
  // The saved key and the saved model are kept when the flags name only the provider.
  assert.deepEqual(await runConfigure({ memory: "embedded", memoryLlmProvider: "anthropic", env: {} }, embedded.deps()), { changed: false });
  assert.deepEqual([readFileSync(cloud.paths.config, "utf8"), readFileSync(embedded.paths.config, "utf8")], before);
  assert.deepEqual(cloud.env(), { FLYWHEEL_HINDSIGHT_API_KEY: "hsk_test" });
  assert.ok(cloud.said.includes("Nothing changed. The memory service is already Hindsight Cloud."));
  assert.ok(embedded.said.some((l) => l.startsWith("Nothing changed.")));
});

test("configure on a running instance says which restart makes the change take effect, and restarts nothing", async () => {
  const service = instance("running-service", defaultConfig("running-service").hindsight);
  await runConfigure({ memory: "external", memoryUrl: "https://hindsight.example.com", env: {} }, service.deps({ running: () => true, serviceInstalled: async () => true }));
  assert.ok(service.said.some((l) => l.includes("flywheel service restart")), service.said.join("\n"));
  const terminal = instance("running-terminal", defaultConfig("running-terminal").hindsight);
  await runConfigure({ memory: "external", memoryUrl: "https://hindsight.example.com", env: {} }, terminal.deps({ running: () => true }));
  assert.ok(terminal.said.some((l) => l.includes("flywheel stop") && l.includes("flywheel start")), terminal.said.join("\n"));
});

test("configure removes an FLYWHEEL_HINDSIGHT_URL in the instance .env, because it wins over config.json", async () => {
  const i = instance("env-url", defaultConfig("env-url").hindsight, "FLYWHEEL_HINDSIGHT_URL=http://127.0.0.1:9999\n");
  await runConfigure({ memory: "external", memoryUrl: "https://hindsight.example.com", env: {} }, i.deps());
  assert.deepEqual(i.config().hindsight, { mode: "external", url: "https://hindsight.example.com" });
  assert.deepEqual(i.env(), {});
});

test("configure with a new key for the same Hindsight Cloud keeps the block and changes only the key", async () => {
  const i = instance("new-key", { mode: "external", url: HINDSIGHT_CLOUD_URL }, "FLYWHEEL_HINDSIGHT_API_KEY=hsk_old\n");
  assert.deepEqual(await runConfigure({ memory: "cloud", memoryApiKey: "hsk_new", env: {} }, i.deps()), { changed: true });
  assert.deepEqual(i.config().hindsight, { mode: "external", url: HINDSIGHT_CLOUD_URL });
  assert.deepEqual(i.env(), { FLYWHEEL_HINDSIGHT_API_KEY: "hsk_new" });
  assert.ok(i.said.includes("The memory service stays Hindsight Cloud. Its API key changed."), i.said.join("\n"));
});

test("configure with no --memory and no terminal names the flag", async () => {
  const i = instance("no-flag", defaultConfig("no-flag").hindsight);
  assert.equal((await runConfigure({ env: {} }, i.deps())).exitCode, 1);
  assert.ok(i.said.some((l) => l.includes("--memory embedded|cloud|external")));
});

test("configure --memory cloud on an instance already on Hindsight Cloud keeps the saved key and asks for nothing", async () => {
  const i = instance("keep-cloud-key", { mode: "external", url: HINDSIGHT_CLOUD_URL }, "FLYWHEEL_HINDSIGHT_API_KEY=hsk_saved\n");
  let asked = 0;
  const result = await runConfigure({ memory: "cloud", env: {} }, i.deps({ interactive: true, askApiKey: async () => (asked += 1, "hsk_typed") }));
  assert.deepEqual(result, { changed: false });
  assert.equal(asked, 0);
  assert.deepEqual(i.env(), { FLYWHEEL_HINDSIGHT_API_KEY: "hsk_saved" });
});

test("configure in a terminal hands the question what the instance uses now, with its saved key", async () => {
  const i = instance("saved-to-question", { mode: "external", url: HINDSIGHT_CLOUD_URL }, "FLYWHEEL_HINDSIGHT_API_KEY=hsk_saved\n");
  let seen: unknown;
  await runConfigure({ env: {} }, i.deps({ interactive: true, chooseMemory: async (_h, _a, saved) => ((seen = saved), null) }));
  assert.deepEqual(seen, { kind: "cloud", url: HINDSIGHT_CLOUD_URL, apiKey: "hsk_saved" });
});

test("configure --memory embedded with no provider and no terminal writes nothing and names the flag", async () => {
  const i = instance("embedded-no-provider", { mode: "external", url: HINDSIGHT_CLOUD_URL }, "FLYWHEEL_HINDSIGHT_API_KEY=hsk_test\n");
  const before = readFileSync(i.paths.config, "utf8");
  const result = await runConfigure({ memory: "embedded", env: {} }, i.deps());
  assert.equal(result.exitCode, 1);
  assert.equal(readFileSync(i.paths.config, "utf8"), before);
  assert.ok(i.said.some((l) => l.includes("--memory-llm-provider anthropic|openai|gemini|ollama")), i.said.join("\n"));
});

test("configure --memory embedded with a key that the provider refuses writes nothing and says so", async () => {
  const i = instance("embedded-bad-key", defaultConfig("embedded-bad-key").hindsight, "FLYWHEEL_LOG_LEVEL=debug\n");
  const before = readFileSync(i.paths.config, "utf8");
  const result = await runConfigure(
    { memory: "embedded", memoryLlmProvider: "openai", memoryApiKey: "sk-wrong", env: {} },
    i.deps({ checkModel: async () => ({ ok: false, reason: "refused" }) }),
  );
  assert.deepEqual(result, { changed: false, exitCode: 1 });
  assert.equal(readFileSync(i.paths.config, "utf8"), before);
  assert.deepEqual(i.env(), { FLYWHEEL_LOG_LEVEL: "debug" });
  assert.ok(i.said.some((l) => l.includes("OpenAI refused the API key. Check the key and enter it again. Nothing changed.")), i.said.join("\n"));
});

test("configure --memory embedded with a model that the provider does not list writes nothing and lists what it has", async () => {
  const i = instance("embedded-no-model", defaultConfig("embedded-no-model").hindsight);
  const result = await runConfigure(
    { memory: "embedded", memoryLlmProvider: "anthropic", memoryLlmModel: "claude-gone", memoryApiKey: "sk-ant-test", env: {} },
    i.deps({ checkModel: async () => ({ ok: false, reason: "no_model", available: ["claude-haiku-4-5-20251001"] }) }),
  );
  assert.equal(result.exitCode, 1);
  assert.ok(i.said.some((l) => l.includes("Anthropic does not list the model claude-gone. It lists: claude-haiku-4-5-20251001.")), i.said.join("\n"));
});

test("configure --memory embedded with Ollama keeps the ports, stores the address and model, and removes the old key", async () => {
  const start = { ...defaultConfig("to-ollama").hindsight, port: 8890, pg0Port: 54340, llmProvider: "anthropic", llmModel: "claude-haiku-4-5-20251001" } as InstanceConfig["hindsight"];
  const i = instance("to-ollama", start, "HINDSIGHT_API_LLM_API_KEY=sk-ant-test\n");
  const result = await runConfigure({ memory: "embedded", memoryLlmProvider: "ollama", memoryLlmModel: "llama3.2", memoryLlmBaseUrl: "http://10.0.0.5:11434/", env: {} }, i.deps());
  assert.deepEqual(result, { changed: true });
  const hindsight = i.config().hindsight;
  assert.ok(hindsight.mode === "managed");
  assert.equal(hindsight.port, 8890, "the same memory service keeps its port");
  assert.equal(hindsight.pg0Port, 54340);
  assert.equal(hindsight.llmProvider, "ollama");
  assert.equal(hindsight.llmModel, "llama3.2");
  assert.equal(hindsight.llmBaseUrl, "http://10.0.0.5:11434");
  assert.deepEqual(i.env(), {}, "Ollama needs no key");
  assert.deepEqual(i.checked, ["ollama llama3.2 http://10.0.0.5:11434 no key"]);
  assert.ok(i.said.some((l) => l.includes("Its model changed.")), i.said.join("\n"));
  assert.ok(i.said.includes("Embedded Hindsight reads each run with llama3.2 on Ollama at http://10.0.0.5:11434."), i.said.join("\n"));
});

test("configure --memory-llm-provider ollama with no model writes nothing and names the flag", async () => {
  const i = instance("ollama-no-model", defaultConfig("ollama-no-model").hindsight);
  const result = await runConfigure({ memory: "embedded", memoryLlmProvider: "ollama", env: {} }, i.deps());
  assert.equal(result.exitCode, 1);
  assert.ok(i.said.some((l) => l.includes("--memory-llm-model")), i.said.join("\n"));
});

test("fresh embedded OpenAI configuration checks and saves Hindsight's default model", async () => {
  const i = instance("openai-default", { mode: "external", url: HINDSIGHT_CLOUD_URL });
  const result = await runConfigure({ memory: "embedded", memoryLlmProvider: "openai", memoryApiKey: "sk-test", env: {} }, i.deps());
  assert.deepEqual(result, { changed: true });
  const hindsight = i.config().hindsight;
  assert.ok(hindsight.mode === "managed");
  assert.equal(hindsight.llmModel, "gpt-6-luna");
  assert.equal(i.checked.length, 1);
  assert.match(i.checked[0]!, /^openai gpt-6-luna /);
});
