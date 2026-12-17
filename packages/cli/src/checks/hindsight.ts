import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DetectedHarnessKind } from "@hindsightai/shared";
import { HINDSIGHT_CLOUD_URL, hindsightUrl, isManaged, readEnvFile, type HindsightLlmProvider } from "../config";
import { memoryDataDir } from "../instance-backup";
import { DEFAULT_OLLAMA_URL, isMemoryModelProvider, MEMORY_MODEL_KEY, PROVIDER_LABEL } from "../memory-model";
import { SIGN_IN, startCommand } from "./shared";
import type { Check, CheckResult, CheckState } from "./types";

/** The model key that only the memory service reads. `onboard` and `configure` save it. */
const KEY = MEMORY_MODEL_KEY;
const CHOOSE = "Run `flywheel configure --memory embedded` to choose a model and enter its key";

/** Two providers from before the model question. They sign in through a coding agent already on the machine. */
const SIGN_IN_PROVIDERS: Partial<Record<HindsightLlmProvider, { kind: DetectedHarnessKind; label: string }>> = {
  "claude-code": { kind: "claude_local", label: "Claude Code" },
  "openai-codex": { kind: "codex_local", label: "Codex" },
};

const NO_MODEL = "Embedded Hindsight has no model: agents run, but nothing is learned between runs";

async function memoryModel(ctx: Parameters<Check>[0], state: CheckState): Promise<CheckResult[]> {
  const config = state.config;
  // Only a service this instance runs is this instance's business: one the operator points at brings its own model.
  if (!config || config.hindsight.mode !== "managed") return [];
  const result = (status: CheckResult["status"], message: string, fix?: string): CheckResult[] => [{ name: "Memory model", status, message, ...(fix === undefined ? {} : { fix }) }];

  // A sign-in provider: a key would not help, because the service signs in as the coding agent it was set up with.
  const signIn = SIGN_IN_PROVIDERS[config.hindsight.llmProvider];
  if (signIn) {
    const harness = (await state.harnesses()).items.find((h) => h.kind === signIn.kind);
    if (harness?.status === "ready") return result("pass", `Embedded Hindsight reads each run with your ${signIn.label} sign-in`);
    // The line above this one already says the sign-in check did not answer and what to do about it.
    if (harness?.status === "unknown") return result("warn", `Set up to use your ${signIn.label} sign-in, which could not be confirmed`);
    return result("warn", `${NO_MODEL}: it was set up to use your ${signIn.label} sign-in, and ${signIn.label} is not signed in`, SIGN_IN[signIn.kind] ?? `Sign in to ${signIn.label}`);
  }

  const { llmProvider, llmModel, llmBaseUrl } = config.hindsight;
  const which = isMemoryModelProvider(llmProvider) && llmModel ? `${llmModel} from ${PROVIDER_LABEL[llmProvider]}` : llmProvider;
  if (llmProvider === "ollama") return result("pass", `Embedded Hindsight reads each run with ${llmModel ?? "the default model"} on Ollama at ${llmBaseUrl ?? DEFAULT_OLLAMA_URL}`);
  if ((ctx.env[KEY] ?? "").trim()) return result("pass", `Embedded Hindsight reads each run with ${which}, with the ${KEY} set in this environment`);
  if ((readEnvFile(ctx.paths.envFile)[KEY] ?? "").trim()) return result("pass", `Embedded Hindsight reads each run with ${which}, with the ${KEY} set in ${ctx.paths.envFile}`);
  return result("warn", NO_MODEL, CHOOSE);
}

/**
 * Where pg0 keeps the memory service's data, for a service that runs on this machine through uvx or a checkout.
 * `update` backs that directory up, so a missing one means the backup has no memory data in it.
 */
function memoryData(ctx: Parameters<Check>[0], state: CheckState): CheckResult[] {
  const config = state.config;
  const userHome = ctx.env.HOME;
  if (!config || !isManaged(config) || config.hindsight.runner === "docker" || !userHome) return [];
  const dir = memoryDataDir(config, userHome);
  if (existsSync(join(dir, "data"))) return [{ name: "Memory data", status: "pass", message: `Kept in ${dir}` }];
  return [{ name: "Memory data", status: "warn", message: `There is no memory data in ${dir}`, fix: "Start Flywheel once. The memory service makes the directory on its first start. Until then, `update` backs up no memory data" }];
}

/** Whether the memory service answers, whether it has a model to think with, and where its data is. */
export const hindsightCheck: Check = async (ctx, state) => [...(await memoryService(ctx, state)), ...memoryData(ctx, state)];

const memoryService: Check = async (ctx, state) => {
  const config = state.config;
  if (!config) return [];
  if (config.hindsight.mode === "fake") {
    return [{ name: "Memory service", status: "pass", message: "Simulated for this instance; nothing is downloaded or started" }];
  }
  const url = hindsightUrl(config);
  const cloud = config.hindsight.mode === "external" && url.replace(/\/+$/, "") === HINDSIGHT_CLOUD_URL;
  if (cloud && !(ctx.env.FLYWHEEL_HINDSIGHT_API_KEY ?? readEnvFile(ctx.paths.envFile).FLYWHEEL_HINDSIGHT_API_KEY ?? "").trim()) {
    return [{ name: "Memory service", status: "fail", message: "Hindsight Cloud has no API key", fix: "Get a key at https://ui.hindsight.vectorize.io, then run `flywheel configure --memory cloud`. It asks for the key" }];
  }
  if (await ctx.healthy(url)) {
    const where = cloud ? "Hindsight Cloud, answering" : config.hindsight.mode === "external" ? `Your Hindsight at ${url}, answering. Flywheel uses it and never replaces it` : `Embedded Hindsight, answering on :${config.hindsight.port}`;
    return [{ name: "Memory service", status: "pass", message: where }, ...(await memoryModel(ctx, state))];
  }
  if (cloud) return [{ name: "Memory service", status: "fail", message: `Hindsight Cloud does not answer at ${url}`, fix: "Check this computer's internet connection" }];
  if (config.hindsight.mode === "external") {
    return [{ name: "Memory service", status: "fail", message: `Nothing answers at ${url}`, fix: "Start it, or set FLYWHEEL_HINDSIGHT_URL to one that is running" }];
  }
  // Managed and not answering. When the tool that fetches it is not here yet, say so: the first start takes minutes
  // rather than seconds, and an operator who does not know that reads the wait as a hang.
  const haveUv = existsSync(ctx.paths.uv) || (await ctx.exec("uvx", ["--version"], { timeoutMs: 5000 })).code === 0;
  const firstStart = haveUv || ctx.env.FLYWHEEL_BUNDLED_MEMORY ? "" : "; the first start downloads it, which takes several minutes";
  return [{ name: "Memory service", status: "fail", message: `Embedded Hindsight is not running on :${config.hindsight.port}${firstStart}`, fix: await startCommand(state) }, ...(await memoryModel(ctx, state))];
};
