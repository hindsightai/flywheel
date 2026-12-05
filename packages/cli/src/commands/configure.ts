import * as p from "@clack/prompts";
import { Option, type Command } from "commander";
import pc from "picocolors";
import { HINDSIGHT_CLOUD_URL, readConfig, readEnvFile, writeConfig, type HindsightLlmProvider, type InstanceConfig } from "../config";
import { realExec, type Exec } from "../exec";
import { removeEnvValue, writeEnvValue } from "../harness-setup";
import { healthy as realHealthy, memoryAccess, type MemoryAccess } from "../hindsight";
import { currentPaths, type InstancePaths } from "../home";
import { readPid } from "../pid";
import { detectServiceManager } from "../service-manager";
import {
  askMemoryModel,
  checkMemoryModel,
  DEFAULT_MEMORY_MODEL,
  DEFAULT_OLLAMA_URL,
  MEMORY_MODEL_KEY,
  MEMORY_MODEL_PROVIDERS,
  memoryModelProblem,
  needsKey,
  PROVIDER_LABEL,
  type MemoryModel,
  type MemoryModelCheck,
  type MemoryModelProvider,
  type SavedMemoryModel,
} from "../memory-model";
import { accessProblem, askMemory, embeddedModelNote, planManagedHindsight, type MemoryChoice, type SavedMemory } from "./onboard";

const API_KEY = "HOS_HINDSIGHT_API_KEY";
const MEMORY_KINDS = ["embedded", "cloud", "external"] as const;

export interface ConfigureOptions {
  /** The memory service to use. With no value, a person at the terminal chooses. */
  memory?: MemoryChoice["kind"] | undefined;
  memoryUrl?: string | undefined;
  memoryApiKey?: string | undefined;
  /** The model provider of Embedded Hindsight, for --memory embedded. With no value, a person at the terminal chooses. */
  memoryLlmProvider?: MemoryModelProvider | undefined;
  memoryLlmModel?: string | undefined;
  /** The address of Ollama, for --memory-llm-provider ollama. */
  memoryLlmBaseUrl?: string | undefined;
  env: NodeJS.ProcessEnv;
}

export interface ConfigureDeps {
  paths: InstancePaths;
  healthy?: ((url: string) => Promise<boolean>) | undefined;
  /** Whether a memory service on another computer reads banks with the API key. */
  access?: ((url: string, apiKey: string | undefined) => Promise<MemoryAccess>) | undefined;
  isPortFree?: ((port: number) => Promise<boolean>) | undefined;
  exec?: Exec | undefined;
  /** Whether the provider takes the key and lists the model of Embedded Hindsight. */
  checkModel?: ((model: MemoryModel) => Promise<MemoryModelCheck>) | undefined;
  /** The model of Embedded Hindsight. Asked of a person at the terminal when --memory embedded names no provider. */
  askModel?: ((saved?: SavedMemoryModel) => Promise<MemoryModel | null>) | undefined;
  say?: ((line: string) => void) | undefined;
  /** Whether a person is at this terminal. Decided from the terminal unless a test says. */
  interactive?: boolean | undefined;
  /** Where memory is kept. Asked of a person at the terminal when no --memory is given. */
  chooseMemory?: ((healthy: (url: string) => Promise<boolean>, access: (url: string, apiKey: string | undefined) => Promise<MemoryAccess>, saved?: SavedMemory) => Promise<MemoryChoice | null>) | undefined;
  /** The Hindsight Cloud API key. Asked of a person at the terminal when no key is given. */
  askApiKey?: (() => Promise<string | null>) | undefined;
  /** Whether the supervisor of this instance runs now. */
  running?: (() => boolean) | undefined;
  /** Whether a background service runs this instance. */
  serviceInstalled?: (() => Promise<boolean>) | undefined;
}

export interface ConfigureResult {
  changed: boolean;
  exitCode?: number | undefined;
}

/** The name of a memory service, as a person reads it. */
function describe(memory: InstanceConfig["hindsight"]): string {
  if (memory.mode === "managed") return `Embedded Hindsight, on this computer at :${memory.port}`;
  if (memory.mode === "fake") return "a simulated memory service";
  return isCloud(memory.url) ? "Hindsight Cloud" : `your Hindsight at ${memory.url}`;
}

const isCloud = (url: string) => url.replace(/\/+$/, "") === HINDSIGHT_CLOUD_URL;
const sameUrl = (a: string, b: string) => a.replace(/\/+$/, "") === b.replace(/\/+$/, "");

async function askCloudKey(): Promise<string | null> {
  const key = await p.password({ message: "Hindsight Cloud API key", validate: (v) => (v?.trim() ? undefined : "Enter the API key.") });
  return p.isCancel(key) ? null : key.trim();
}

/** The memory service the person asked for, from the flags, the environment, or the terminal. A string is the reason there is none. */
async function resolveChoice(
  options: ConfigureOptions,
  deps: ConfigureDeps,
  interactive: boolean,
  healthy: (url: string) => Promise<boolean>,
  access: (url: string, apiKey: string | undefined) => Promise<MemoryAccess>,
  saved: SavedMemory,
): Promise<MemoryChoice | string | null> {
  const flagKey = options.memoryApiKey?.trim() || options.env[API_KEY]?.trim() || undefined;
  if (options.memory === undefined) {
    if (!interactive) return `Name the memory service with --memory ${MEMORY_KINDS.join("|")}.`;
    return (deps.chooseMemory ?? askMemory)(healthy, access, saved);
  }
  if (options.memory === "embedded") {
    const provider = options.memoryLlmProvider;
    if (provider === undefined) {
      if (!interactive) return `Name the model of Embedded Hindsight with --memory-llm-provider ${MEMORY_MODEL_PROVIDERS.join("|")}.`;
      const model = await (deps.askModel ?? askMemoryModel)(saved.model);
      return model ? { kind: "embedded", model } : null;
    }
    const kept = saved.model?.provider === provider ? saved.model : undefined;
    const name = options.memoryLlmModel?.trim() || kept?.model || (provider === "ollama" ? undefined : DEFAULT_MEMORY_MODEL[provider]);
    if (!name) return "--memory-llm-provider ollama needs the model in --memory-llm-model.";
    const baseUrl = provider === "ollama" ? (options.memoryLlmBaseUrl?.trim() || kept?.baseUrl || DEFAULT_OLLAMA_URL).replace(/\/+$/, "") : undefined;
    if (baseUrl && !URL.canParse(baseUrl)) return `${baseUrl} is not an address. Give one that starts with http:// or https://.`;
    const apiKey = needsKey(provider) ? options.memoryApiKey?.trim() || options.env[MEMORY_MODEL_KEY]?.trim() || kept?.apiKey : undefined;
    if (needsKey(provider) && !apiKey) return `${PROVIDER_LABEL[provider]} needs an API key. Set ${MEMORY_MODEL_KEY} in the environment, or run this command in a terminal.`;
    const model: MemoryModel = { provider, model: name, ...(baseUrl ? { baseUrl } : {}), ...(apiKey ? { apiKey } : {}) };
    const problem = memoryModelProblem(await (deps.checkModel ?? checkMemoryModel)(model), model);
    if (problem) return `${problem} Nothing changed.`;
    return { kind: "embedded", model };
  }
  if (options.memory === "cloud") {
    // An instance already on Hindsight Cloud keeps its saved key. Nobody types it again to keep the same service.
    const kept = saved.kind === "cloud" ? saved.apiKey : undefined;
    const apiKey = flagKey ?? kept ?? (interactive ? await (deps.askApiKey ?? askCloudKey)() : undefined);
    if (apiKey === null) return null;
    if (!apiKey) return `Hindsight Cloud needs an API key. Set ${API_KEY} in the environment, or run this command in a terminal. Get a key at https://ui.hindsight.vectorize.io.`;
    return { kind: "cloud", apiKey };
  }
  const url = options.memoryUrl?.trim();
  if (!url) return "--memory external needs the address of your Hindsight in --memory-url.";
  if (!URL.canParse(url)) return `${url} is not an address. Give one that starts with http:// or https://.`;
  return { kind: "external", url, apiKey: flagKey };
}

/**
 * Changes the memory service of this instance. It writes config.json and the API key in the instance .env. It checks
 * that a memory service on another computer accepts the API key before it writes anything. It does not restart the
 * instance.
 */
export async function runConfigure(options: ConfigureOptions, deps: ConfigureDeps): Promise<ConfigureResult> {
  const { paths } = deps;
  const say = deps.say ?? ((line: string) => console.log(line));
  const healthy = deps.healthy ?? realHealthy;
  const access = deps.access ?? memoryAccess;
  const exec = deps.exec ?? realExec;
  const interactive = deps.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const fail = (line: string): ConfigureResult => {
    say(pc.red(line));
    return { changed: false, exitCode: 1 };
  };

  const config = readConfig(paths);
  if (!config) return fail(`There is no ${paths.config}. Run ${pc.cyan("hindsight-os onboard")} first.`);

  const savedKey = readEnvFile(paths.envFile)[API_KEY];
  const savedModelKey = readEnvFile(paths.envFile)[MEMORY_MODEL_KEY];
  const saved: SavedMemory =
    config.hindsight.mode === "managed"
      ? { kind: "embedded", model: { provider: config.hindsight.llmProvider, model: config.hindsight.llmModel, baseUrl: config.hindsight.llmBaseUrl, apiKey: savedModelKey } }
      : config.hindsight.mode === "fake"
        ? { kind: "embedded" }
        : { kind: isCloud(config.hindsight.url) ? "cloud" : "external", url: config.hindsight.url, apiKey: savedKey };
  const choice = await resolveChoice(options, deps, interactive, healthy, access, saved);
  if (choice === null) {
    say("Nothing changed.");
    return { changed: false };
  }
  if (typeof choice === "string") return fail(choice);
  const apiKey = choice.kind === "embedded" ? undefined : choice.apiKey;
  const model = choice.kind === "embedded" ? choice.model : undefined;
  // The env file cannot hold these. Say so before anything is written.
  if ((apiKey && /[\s#]/.test(apiKey)) || (model?.apiKey && /[\s#]/.test(model.apiKey))) return fail("The API key cannot hold a space or a #.");

  const envKey = readEnvFile(paths.envFile)[API_KEY];
  const current = config.hindsight;
  const url = choice.kind === "embedded" ? null : choice.kind === "cloud" ? HINDSIGHT_CLOUD_URL : choice.url;
  // The same memory service. Only its API key, or the model of Embedded Hindsight, can still be different.
  const sameService = url === null ? current.mode === "managed" : current.mode === "external" && sameUrl(current.url, url);
  const sameModel =
    current.mode === "managed" &&
    (model === undefined ||
      (model.provider === current.llmProvider && model.model === current.llmModel && model.baseUrl === current.llmBaseUrl && model.apiKey === savedModelKey));
  if (sameService && (url === null ? sameModel : apiKey === envKey)) {
    say(`Nothing changed. The memory service is already ${describe(current)}.`);
    return { changed: false };
  }

  let next: InstanceConfig["hindsight"];
  let modelNote: string | null = null;
  if (url === null) {
    if (current.mode === "managed") {
      // The same memory service on the same ports. Only its model changes.
      const { llmModel: _model, llmBaseUrl: _baseUrl, ...kept } = current;
      next = model ? { ...kept, llmProvider: model.provider, llmModel: model.model, ...(model.baseUrl ? { llmBaseUrl: model.baseUrl } : {}) } : current;
    } else {
      next = (await planManagedHindsight({ instanceId: config.instanceId, env: options.env, database: config.database, model }, { isPortFree: deps.isPortFree })).hindsight;
    }
    modelNote = embeddedModelNote(model);
  } else {
    // A memory service that does not answer now, or refuses the key, would leave every memory feature broken after the
    // restart. The health check answers without a key, so the check asks for the banks with the key.
    const problem = accessProblem(await access(url, apiKey), isCloud(url) ? "Hindsight Cloud" : `Your Hindsight at ${url}`, url, apiKey);
    if (problem) return fail(`${problem} Nothing changed.`);
    next = { mode: "external", url };
  }

  writeConfig(paths, { ...config, hindsight: next });
  say(sameService ? (url === null ? `The memory service stays ${describe(next)}. Its model changed.` : `The memory service stays ${describe(next)}. Its API key changed.`) : `Memory service: ${describe(next)}. It was ${describe(current)}.`);
  if (model?.apiKey) {
    writeEnvValue(paths.envFile, MEMORY_MODEL_KEY, model.apiKey);
    say(`Saved the ${PROVIDER_LABEL[model.provider]} API key as ${MEMORY_MODEL_KEY} in ${paths.envFile}.`);
  } else if (savedModelKey !== undefined && removeEnvValue(paths.envFile, MEMORY_MODEL_KEY)) {
    say(`Removed ${MEMORY_MODEL_KEY} from ${paths.envFile}. The memory service does not use it now.`);
  }
  if (apiKey) {
    writeEnvValue(paths.envFile, API_KEY, apiKey);
    say(`Saved the API key as ${API_KEY} in ${paths.envFile}.`);
  } else if (envKey !== undefined && removeEnvValue(paths.envFile, API_KEY)) {
    say(`Removed ${API_KEY} from ${paths.envFile}. The new memory service does not use it.`);
  }
  // The instance .env wins over config.json, so an old address there would hide this change.
  if (removeEnvValue(paths.envFile, "HOS_HINDSIGHT_URL")) say(`Removed HOS_HINDSIGHT_URL from ${paths.envFile}. config.json now names the memory service.`);
  if (options.env.HOS_HINDSIGHT_URL) say(pc.yellow(`HOS_HINDSIGHT_URL is set in this shell. It wins over config.json when Hindsight OS starts from this shell. Unset it.`));
  if (modelNote) say(modelNote);
  if (!sameService && current.mode !== "fake") say("The memory that the old memory service keeps stays there. Hindsight OS does not copy it to the new one.");

  const running = (deps.running ?? (() => readPid(paths) !== null))();
  if (!running) {
    say(`The change takes effect when Hindsight OS starts. Run ${pc.cyan("hindsight-os start")}.`);
    return { changed: true };
  }
  const serviceInstalled = deps.serviceInstalled ?? (async () => {
    const manager = await detectServiceManager({ instanceId: paths.instanceId, userHome: options.env.HOME ?? "", cli: paths.managedCli, hosHome: paths.home, logDir: paths.logs, exec });
    return manager !== null && (await manager.status()).installed;
  });
  say(
    (await serviceInstalled())
      ? `Hindsight OS still uses the old memory service until it restarts. Run ${pc.cyan("hindsight-os service restart")}.`
      : `Hindsight OS still uses the old memory service until it restarts. Run ${pc.cyan("hindsight-os stop")}, then ${pc.cyan("hindsight-os start")}.`,
  );
  return { changed: true };
}

export function registerConfigureCommand(program: Command): void {
  program
    .command("configure")
    .description("Change the memory service of this instance")
    .addOption(new Option("--memory <kind>", "the memory service: embedded (on this computer), cloud (Hindsight Cloud) or external (your own Hindsight)").choices(MEMORY_KINDS))
    .option("--memory-url <url>", "the address of your Hindsight, for --memory external")
    .option("--memory-api-key <key>", `the API key of the memory service, or of the model of Embedded Hindsight. Your shell history keeps a key given here. Set ${API_KEY} (or ${MEMORY_MODEL_KEY} for Embedded Hindsight) in the environment instead, or type the key at the prompt`)
    .addOption(new Option("--memory-llm-provider <provider>", "the model provider of Embedded Hindsight, for --memory embedded").choices(MEMORY_MODEL_PROVIDERS))
    .option("--memory-llm-model <model>", "the model of Embedded Hindsight. Each provider except Ollama has a default")
    .option("--memory-llm-base-url <url>", `the address of Ollama, for --memory-llm-provider ollama (default ${DEFAULT_OLLAMA_URL})`)
    .action(async (opts: { memory?: MemoryChoice["kind"]; memoryUrl?: string; memoryApiKey?: string; memoryLlmProvider?: MemoryModelProvider; memoryLlmModel?: string; memoryLlmBaseUrl?: string }) => {
      const paths = currentPaths(program.opts<{ instance?: string }>().instance);
      const result = await runConfigure(
        { memory: opts.memory, memoryUrl: opts.memoryUrl, memoryApiKey: opts.memoryApiKey, memoryLlmProvider: opts.memoryLlmProvider, memoryLlmModel: opts.memoryLlmModel, memoryLlmBaseUrl: opts.memoryLlmBaseUrl, env: process.env },
        { paths },
      );
      if (result.exitCode) process.exitCode = result.exitCode;
    });
}
