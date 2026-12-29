import { existsSync } from "node:fs";
import { join } from "node:path";
import * as p from "@clack/prompts";
import type { Command } from "commander";
import pc from "picocolors";
import { clearPostgresFailure, checkPostgresFailure } from "../postgres-start";
import { printBanner } from "../banner";
import { accessHeaders, accessLink, generateAccessToken, readAccessToken, writeAccessToken } from "./access-token";
import { openUrl } from "../browser";
import { ensureBrowser } from "../browser-install";
import { ensureCodexSandbox } from "../codex-sandbox";
import { ensureMedia } from "../media-install";
import { defaultConfig, defaultDatabase, HINDSIGHT_CLOUD_URL, normalizePublicUrl, readConfig, shownUrl, writeConfig, type HindsightLlmProvider, type InstanceConfig, type ManagedHindsight } from "../config";
import { realExec, type Exec } from "../exec";
import { verifyHarnesses, claudeSignedIn, codexSignedIn, setUpHarnesses, terminalHarnessDeps, writeEnvValue } from "../harness-setup";
import { setUpImages, terminalImageChoice } from "../image-setup";
import { healthy as realHealthy, memoryAccess, type MemoryAccess } from "../hindsight";
import { currentPaths, resolveInstanceId, type InstancePaths } from "../home";
import { installManagedCli, packageRoot } from "../managed-install";
import { ensureManagedCli } from "./service";
import { addLauncherToPath } from "../shell-path";
import { readPid } from "../pid";
import { isPortFree as realIsPortFree } from "../ports";
import { ensureSecretsKey } from "../secrets-key";
import { harnessPath, detectServiceManager, type ServiceManager } from "../service-manager";
import { VERSION } from "../version";
import { askMemoryModel, describeMemoryModel, MEMORY_MODEL_KEY, type MemoryModel, type SavedMemoryModel } from "../memory-model";
import { httpAnswers, runStart, webUrl } from "./start";

export interface OnboardOptions {
  instanceId: string;
  yes: boolean;
  /** Install the login-start service (default true outside --dev; asked when interactive). */
  service: boolean;
  browser: boolean;
  media?: boolean | undefined;
  /** Start now in the foreground when no service was installed (default true). */
  start: boolean;
  dev?: boolean | undefined;
  /** The address people use to reach this instance, when a proxy serves it. */
  publicUrl?: string | undefined;
  env: NodeJS.ProcessEnv;
}

export interface OnboardDeps {
  paths?: InstancePaths | undefined;
  isPortFree?: ((port: number) => Promise<boolean>) | undefined;
  healthy?: ((url: string) => Promise<boolean>) | undefined;
  /** The model provider the bundled memory service should use, from the sign-ins on this machine. */
  harnessLogin?: ((exec: Exec) => Promise<HindsightLlmProvider | null>) | undefined;
  exec?: Exec | undefined;
  start?: ((opts: { instance: string; dev: boolean }) => Promise<void>) | undefined;
  installService?: ((manager: ServiceManager) => Promise<void>) | undefined;
  /** Polls until the wizard answers; the tests settle it at once so nothing waits on a real port. */
  waitForUrl?: ((url: string, timeoutMs: number) => Promise<boolean>) | undefined;
  openBrowser?: ((url: string) => Promise<boolean>) | undefined;
  say?: ((line: string) => void) | undefined;
  /** Whether a person is at this terminal. Decided from the terminal unless a test says. */
  interactive?: boolean | undefined;
  /** The harness step. Answers whether it changed any sign-in. */
  setUpHarnesses?: (() => Promise<boolean>) | undefined;
  /** Asks whether agents make images, and sets up the backend. Answers whether the instance .env changed. */
  setUpImages?: (() => Promise<boolean>) | undefined;
  restartService?: (() => Promise<void>) | undefined;
  /** Where memory is kept. Asked of a person at the terminal on a first onboard. */
  chooseMemory?: ((healthy: (url: string) => Promise<boolean>) => Promise<MemoryChoice | null>) | undefined;
  /** The browser step. It finds a browser, or downloads Chrome for Testing. It never throws. */
  ensureBrowser?: ((paths: InstancePaths, o: { exec: Exec; say: (line: string) => void; interactive: boolean; env: NodeJS.ProcessEnv }) => Promise<unknown>) | undefined;
  ensureMedia?: ((paths: InstancePaths, o: { exec: Exec; say: (line: string) => void; interactive: boolean; env: NodeJS.ProcessEnv }) => Promise<unknown>) | undefined;
}

/** Where memory is kept. Embedded Hindsight runs on this computer. The other two are a Hindsight that runs somewhere else. */
export type MemoryChoice = { kind: "embedded"; model?: MemoryModel | undefined } | { kind: "cloud"; apiKey: string } | { kind: "external"; url: string; apiKey?: string | undefined };

/** The line that says which model Embedded Hindsight reads runs with. */
export function embeddedModelNote(model: Pick<MemoryModel, "provider" | "model" | "baseUrl"> | null | undefined): string {
  if (model) return describeMemoryModel(model);
  return `Embedded Hindsight has no model yet, so it learns nothing from runs. Run ${pc.cyan("flywheel configure --memory embedded")} to choose one.`;
}

/** Why a memory service did not take an API key, as a person reads it. Null when it took the key. */
export function accessProblem(access: MemoryAccess, service: string, url: string, apiKey: string | undefined): string | null {
  if (access.ok) return null;
  if (access.reason === "unreachable") return `Nothing answers at ${url}. Check the address and this computer's internet connection.`;
  if (access.reason === "status") return `${service} answered ${access.status} when Flywheel asked for its banks.`;
  return apiKey ? `${service} refused the API key. Check the key and enter it again.` : `${service} needs an API key.`;
}

/**
 * What this instance uses now, so `flywheel configure` starts there. A saved key is kept when the person presses
 * Enter at its prompt: a person who keeps the same memory service never types its key again.
 */
export interface SavedMemory {
  kind: MemoryChoice["kind"];
  url?: string | undefined;
  apiKey?: string | undefined;
  /** The model of Embedded Hindsight, so a person who keeps it never types its key again. */
  model?: SavedMemoryModel | undefined;
}

export async function askMemory(
  healthy: (url: string) => Promise<boolean>,
  access: (url: string, apiKey: string | undefined) => Promise<MemoryAccess> = memoryAccess,
  saved?: SavedMemory | undefined,
  askModel: (saved?: SavedMemoryModel) => Promise<MemoryModel | null> = askMemoryModel,
): Promise<MemoryChoice | null> {
  const now = (kind: MemoryChoice["kind"]) => (saved?.kind === kind ? " (what it uses now)" : "");
  const kind = await p.select<MemoryChoice["kind"]>({
    message: "Where should Flywheel keep memory?",
    initialValue: saved?.kind ?? "cloud",
    options: [
      { value: "cloud", label: `Hindsight Cloud ($5 free credits for new users)${now("cloud")}`, hint: "needs an API key from ui.hindsight.ai" },
      { value: "embedded", label: `Embedded Hindsight${now("embedded")}`, hint: "runs on this computer" },
      { value: "external", label: `External self-hosted Hindsight${now("external")}`, hint: "a Hindsight you run on another server" },
    ],
  });
  if (p.isCancel(kind)) return null;
  if (kind === "embedded") {
    const model = await askModel(saved?.model);
    return model ? { kind, model } : null;
  }
  if (kind === "cloud") {
    const keep = saved?.kind === "cloud" ? saved.apiKey : undefined;
    for (;;) {
      const typed = await p.password({
        message: keep ? "Hindsight Cloud API key (press Enter to keep the saved key)" : "Hindsight Cloud API key",
        validate: (v) => (v?.trim() || keep ? undefined : "Enter the API key."),
      });
      if (p.isCancel(typed)) return null;
      const apiKey = typed.trim() || keep!;
      const problem = accessProblem(await access(HINDSIGHT_CLOUD_URL, apiKey), "Hindsight Cloud", HINDSIGHT_CLOUD_URL, apiKey);
      if (!problem) return { kind, apiKey };
      p.log.warn(problem);
    }
  }
  for (;;) {
    const url = await p.text({
      message: "Address of your Hindsight",
      placeholder: "https://hindsight.example.com",
      ...(saved?.kind === "external" && saved.url ? { initialValue: saved.url } : {}),
      validate: (v) => (URL.canParse(v?.trim() ?? "") ? undefined : "Enter an address that starts with http:// or https://."),
    });
    if (p.isCancel(url)) return null;
    if (!(await healthy(url.trim()))) {
      p.log.warn(`Nothing answers at ${url.trim()}/health. Check the address, or start your Hindsight.`);
      continue;
    }
    const keep = saved?.kind === "external" && saved.url && saved.url.replace(/\/+$/, "") === url.trim().replace(/\/+$/, "") ? saved.apiKey : undefined;
    for (;;) {
      const typed = await p.password({ message: keep ? "API key (press Enter to keep the saved key)" : "API key (leave empty if your Hindsight has none)" });
      if (p.isCancel(typed)) return null;
      const key = typed.trim() || keep || undefined;
      const problem = accessProblem(await access(url.trim(), key), "Your Hindsight", url.trim(), key);
      if (!problem) return { kind, url: url.trim(), apiKey: key };
      p.log.warn(problem);
    }
  }
}

/** `claude auth status` → claude-code; `codex login status` → openai-codex; else null (openai with a key from .env). */
export async function detectHarnessLogin(exec: Exec): Promise<HindsightLlmProvider | null> {
  if (await claudeSignedIn(exec)) return "claude-code";
  if (await codexSignedIn(exec)) return "openai-codex";
  return null;
}

async function pickPort(preferred: number, isPortFree: (p: number) => Promise<boolean>): Promise<number> {
  for (let port = preferred; port < preferred + 100; port += 1) if (await isPortFree(port)) return port;
  throw new Error(`No free port near ${preferred}`);
}

const hidePassword = (url: string) => url.replace(/:[^:@/]+@/, ":***@");

/**
 * The memory service on this computer: a free port, its own pg0 cluster on the first free port above the control
 * plane's database, the package and image of this release, and the model a person chose. A coding agent sign-in is
 * for the harness, and it never becomes the model here.
 */
export async function planManagedHindsight(
  input: { instanceId: string; env: NodeJS.ProcessEnv; database: InstanceConfig["database"]; model?: MemoryModel | undefined },
  deps: Pick<OnboardDeps, "isPortFree"> = {},
): Promise<{ hindsight: ManagedHindsight }> {
  const isPortFree = deps.isPortFree ?? realIsPortFree;
  const base = defaultConfig(input.instanceId).hindsight;
  const port = await pickPort(Number(input.env.FLYWHEEL_HINDSIGHT_PORT) || base.port, isPortFree);
  const pg0Port = await pickPort((input.database.mode === "embedded" ? input.database.port : 54330) + 1, isPortFree);
  const model = input.model;
  return { hindsight: { ...base, port, pg0Port, ...(model ? { llmProvider: model.provider, llmModel: model.model, ...(model.baseUrl ? { llmBaseUrl: model.baseUrl } : {}) } : {}) } };
}

/** The configuration `onboard` would write: defaults, free ports, an external database or memory service when the environment names one. */
export async function planOnboard(
  input: { instanceId: string; env: NodeJS.ProcessEnv; dev: boolean; memory?: MemoryChoice | undefined },
  deps: Pick<OnboardDeps, "isPortFree" | "healthy" | "harnessLogin" | "exec"> = {},
): Promise<{ config: InstanceConfig; notes: string[] }> {
  const isPortFree = deps.isPortFree ?? realIsPortFree;
  const healthy = deps.healthy ?? realHealthy;
  const notes: string[] = [];
  const config: InstanceConfig = defaultConfig(input.instanceId);
  config.server.port = await pickPort(Number(input.env.FLYWHEEL_SERVER_PORT) || config.server.port, isPortFree);
  config.web.port = await pickPort(Number(input.env.FLYWHEEL_WEB_PORT) || config.web.port, isPortFree);
  if (input.env.FLYWHEEL_DATABASE_URL) {
    config.database = { mode: "external", url: input.env.FLYWHEEL_DATABASE_URL };
    notes.push(`database: ${hidePassword(input.env.FLYWHEEL_DATABASE_URL)} (FLYWHEEL_DATABASE_URL)`);
  } else {
    config.database = defaultDatabase(await pickPort(Number(input.env.FLYWHEEL_PG_PORT) || 54330, isPortFree));
    notes.push(`database: embedded Postgres on :${config.database.port}`);
  }
  // Memory simulated in memory, which is what CI, offline work on the web app, and the install verification ask for.
  // Nothing is probed and no model is needed: there is no memory service to find or to give one to.
  if (input.env.FLYWHEEL_HINDSIGHT_MODE === "fake") {
    config.hindsight = { mode: "fake" };
    notes.push("memory service: simulated in memory (FLYWHEEL_HINDSIGHT_MODE=fake)");
    return { config, notes };
  }
  // A Hindsight that runs somewhere else, chosen at the terminal. Its own model reads the runs.
  if (input.memory && input.memory.kind !== "embedded") {
    const url = input.memory.kind === "cloud" ? HINDSIGHT_CLOUD_URL : input.memory.url;
    config.hindsight = { mode: "external", url };
    notes.push(input.memory.kind === "cloud" ? "memory: Hindsight Cloud" : `memory: your Hindsight at ${url}`);
    return { config, notes };
  }
  // The memory service, in order: something the operator named, then one already answering on the conventional port
  // (the user's own is used, never replaced, and nothing is downloaded), else the bundled one.
  const preferredPort = Number(input.env.FLYWHEEL_HINDSIGHT_PORT) || 8888;
  const external = input.env.FLYWHEEL_HINDSIGHT_URL;
  const local = `http://127.0.0.1:${preferredPort}`;
  if (external && (await healthy(external))) {
    config.hindsight = { mode: "external", url: external };
    notes.push(`memory: your Hindsight at ${external} (FLYWHEEL_HINDSIGHT_URL)`);
    return { config, notes };
  }
  if (await healthy(local)) {
    config.hindsight = { mode: "external", url: local };
    notes.push(`memory: your Hindsight, already running at ${local}. Flywheel uses it and never replaces it.`);
    return { config, notes };
  }
  const model = input.memory?.kind === "embedded" ? input.memory.model : undefined;
  const managed = await planManagedHindsight({ instanceId: input.instanceId, env: input.env, database: config.database, model }, deps);
  config.hindsight = managed.hindsight;
  notes.push(`memory: Embedded Hindsight, on this computer at :${managed.hindsight.port}`);
  // A model the operator set in the environment is used as it is. Otherwise the note says what to do.
  if (!model && input.env.HINDSIGHT_API_LLM_PROVIDER) notes.push(`Embedded Hindsight uses the model set in HINDSIGHT_API_LLM_PROVIDER (${input.env.HINDSIGHT_API_LLM_PROVIDER}).`);
  else notes.push(embeddedModelNote(model));
  return { config, notes };
}

async function waitFor(check: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

// Answering is enough: the wizard's page redirects to the visitor's language, and a redirect is not a failure.
const webReachable = (url: string, timeoutMs: number) => waitFor(() => httpAnswers(url), timeoutMs);
/** The first start of a bundled memory service resolves several GB of wheels, so the wait is generous. */
const READY_TIMEOUT_MS = 20 * 60 * 1000;

export async function runOnboard(options: OnboardOptions, deps: OnboardDeps = {}): Promise<void> {
  const paths = deps.paths ?? currentPaths(options.instanceId, options.env);
  const say = deps.say ?? ((line: string) => p.log.message(line));
  const exec = deps.exec ?? realExec;
  const interactive = !options.yes && (deps.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY));
  printBanner(VERSION, say);

  const expected = new Set<string>();
  const harnessDeps = { ...terminalHarnessDeps(exec, say), configured: (kind: string) => expected.add(kind) };
  const verify = (config: InstanceConfig) => verifyHarnesses(config.server.port, expected,
    (url, init) => fetch(url, { ...init, headers: accessHeaders(paths) }));

  /** Which harnesses agents use, and their sign-in. The memory service has its own model, so a sign-in here does not change it. */
  const harnessStep = async (current: InstanceConfig): Promise<{ config: InstanceConfig; changed: boolean }> => {
    const changed = await (deps.setUpHarnesses ?? (() => setUpHarnesses(paths.envFile, harnessDeps)))();
    return { config: current, changed };
  };
  /** Whether agents make images, asked only when no image backend is ready. */
  const imageStep = (): Promise<boolean> =>
    (deps.setUpImages ??
      (() =>
        setUpImages({
          exec,
          envFile: paths.envFile,
          env: options.env,
          say,
          choose: terminalImageChoice,
          askSecret: terminalHarnessDeps(exec, say).askSecret,
          setUpCodex: async () => {
            await setUpHarnesses(paths.envFile, { ...harnessDeps, choose: async () => ["codex-subscription"] });
            return codexSignedIn(exec);
          },
        })))();
  say(pc.dim(`home ${paths.home} · instance ${paths.instanceId}`));

  /**
   * Asked to set this computer up and start it, and it is already started. That is the state the command was asked to
   * reach, so it is not a failure and it is not worth a paragraph: one sentence saying where the instance is.
   *
   * It has to be checked here, before anything else prints. It used to be caught by `runStart` at the very end, after
   * this command had already said it was starting and told the operator to open the wizard — so the screen promised
   * one thing, then the process threw, and the package manager wrapped the throw in two more lines about recursive
   * exec and lifecycle exit codes. Nothing in that told anyone the thing was simply already running.
   */
  const running = options.start === false ? null : readPid(paths);
  if (running !== null) {
    const started = readConfig(paths);
    const harnessChanged = started && interactive ? (await harnessStep(started)).changed : false;
    const imagesChanged = started && interactive && !options.dev ? await imageStep() : false;
    if (!options.dev) await ensureCodexSandbox(exec, say);
    if (started && (harnessChanged || imagesChanged)) {
      const manager = await detectServiceManager({ instanceId: paths.instanceId, userHome: options.env.HOME ?? process.env.HOME ?? "", cli: paths.managedCli, flywheelHome: paths.home, logDir: paths.logs, exec });
      // The definition is written again first: a coding agent installed since then is on a PATH the old one lacks.
      const reinstall = async (m: ServiceManager) => {
        if (!(await m.install({ startNow: true, startOnLogin: true })).changed) await m.restart();
      };
      const restart = deps.restartService ?? (manager && (await manager.status()).installed ? () => reinstall(manager) : null);
      if (restart) {
        await restart();
        if (expected.size) {
          const url = webUrl(started.web.port);
          if (!(await waitFor(() => httpAnswers(url), READY_TIMEOUT_MS))) throw new Error("Flywheel did not restart.");
          await verify(started);
        }
      }
      else say(`Restart it so the new sign-in or key is used: ${pc.cyan("flywheel stop")}, then ${pc.cyan("flywheel start")}.`);
    }
    say(started ? `Already running at ${pc.cyan(webUrl(started.web.port))} (pid ${running}). Nothing to start.` : `Instance ${paths.instanceId} is already running (pid ${running}). Nothing to start.`);
    return;
  }

  // Before anything is written, so a mistyped address leaves nothing behind.
  const publicUrl = options.publicUrl === undefined ? undefined : normalizePublicUrl(options.publicUrl);
  let config = readConfig(paths);
  if (config) {
    say(pc.dim(`Existing configuration kept. Edit it at ${paths.config}, or remove it to start over.`));
    if (publicUrl && config.publicUrl !== publicUrl) {
      config = { ...config, publicUrl };
      writeConfig(paths, config);
      say(`Public address: ${publicUrl}`);
    }
  } else {
    // A memory service the environment names, or a simulated one, is already decided. Otherwise a person chooses.
    const decided = Boolean(options.env.FLYWHEEL_HINDSIGHT_URL) || options.env.FLYWHEEL_HINDSIGHT_MODE === "fake";
    const memory = interactive && !decided ? await (deps.chooseMemory ?? askMemory)(deps.healthy ?? realHealthy) : null;
    const plan = await planOnboard({ instanceId: paths.instanceId, env: options.env, dev: options.dev ?? false, memory: memory ?? undefined }, { ...deps, exec });
    config = publicUrl ? { ...plan.config, publicUrl } : plan.config;
    // Recreating a missing config must not feed an existing legacy cluster to pg0.
    if (config.database.mode === "embedded" && existsSync(join(paths.postgres, "PG_VERSION")) &&
        !existsSync(join(paths.root, "pg0"))) delete config.database.engine;
    writeConfig(paths, config);
    if (memory && memory.kind !== "embedded" && memory.apiKey) writeEnvValue(paths.envFile, "FLYWHEEL_HINDSIGHT_API_KEY", memory.apiKey);
    if (memory?.kind === "embedded" && memory.model?.apiKey) writeEnvValue(paths.envFile, MEMORY_MODEL_KEY, memory.model.apiKey);
    for (const note of plan.notes) say(note);
  }
  const key = ensureSecretsKey(paths);
  say(key.created ? `Generated the secrets key at ${pc.dim(key.path)}` : pc.dim("Secrets key present"));
  // Every instance asks for a token, including one on this computer alone. Agents run on this computer, and an
  // agent's shell or browser reaches the API over loopback like the person does. `flywheel access-token --off`
  // removes it.
  let accessToken = readAccessToken(paths);
  if (!accessToken) {
    accessToken = generateAccessToken();
    writeAccessToken(paths, accessToken);
    say(`Made an access token. Open Flywheel with this link: ${pc.cyan(accessLink(config, accessToken))}`);
  }
  if (interactive) config = (await harnessStep(config)).config;
  else if (!(await (deps.harnessLogin ?? detectHarnessLogin)(exec))) say(`No harness is signed in, so agents cannot run yet. Run ${pc.cyan("flywheel onboard")} in a terminal, or sign in from the web app.`);
  if (config.hindsight.mode === "managed") say(pc.dim("The memory service downloads several GB on its first start; later starts take seconds."));
  // Agents need a browser, and the server looks for one when it starts. A developer stack uses the developer's own.
  if (!options.dev) await (deps.ensureBrowser ?? ensureBrowser)(paths, { exec, say, interactive, env: options.env });
  // The media tools agents make videos with. A failure stops nothing, and each missing part prints its command.
  if (!options.dev && options.media === true) await (deps.ensureMedia ?? ensureMedia)(paths, { exec, say, interactive, env: options.env });
  if (!options.dev && interactive) await imageStep();

  if (!options.dev) await ensureCodexSandbox(exec, say);

  // The service runs a managed copy, never an npx cache path.
  let manager: ServiceManager | null = null;
  if (options.service && !options.dev) {
    manager = await detectServiceManager({ instanceId: paths.instanceId, userHome: options.env.HOME ?? process.env.HOME ?? "", cli: paths.managedCli, flywheelHome: paths.home, logDir: paths.logs, exec });
    if (!manager) say(pc.yellow(`No background service manager on this platform; start it with ${pc.cyan("flywheel start")} in a terminal.`));
  }
  let installService = manager !== null;
  if (manager && interactive) {
    const answer = await p.confirm({ message: "Start Flywheel at login and keep it running in the background?", initialValue: true });
    installService = !p.isCancel(answer) && answer;
  }
  const url = webUrl(config.web.port);
  const shown = accessLink(config, accessToken);
  if (manager && installService) {
    clearPostgresFailure(paths);
    await (deps.installService ?? (async (m: ServiceManager) => void (await m.install({ startNow: true, startOnLogin: true }))))(manager);
    say(`Running in the background from now on, and after every login (${manager.name}).`);
    const ready = await (deps.waitForUrl?.(url, READY_TIMEOUT_MS) ?? waitFor(() => {
      checkPostgresFailure(paths);
      return httpAnswers(url);
    }, READY_TIMEOUT_MS));
    if (!ready) throw new Error(`It did not finish starting within 20 minutes. ${paths.logs}/supervisor.log says what it was doing; \`flywheel doctor\` checks the rest.`);
    if (expected.size) await verify(config);
    if (options.browser) await (deps.openBrowser ?? openUrl)(shown);
    say(`Open ${pc.cyan(shown)} to name your organization.`);
    return;
  }
  if (!options.start) {
    say(`Configured. Start it with ${pc.cyan("flywheel start")}.`);
    return;
  }
  if (options.browser) {
    // The browser opens when there is something to show; `start` below does not return until it is stopped.
    void (deps.waitForUrl ?? webReachable)(url, READY_TIMEOUT_MS).then((ok) => (ok ? (deps.openBrowser ?? openUrl)(shown) : false));
  }
  say(`Starting here in this terminal; open ${pc.cyan(shown)} to name your organization.`);
  await (deps.start ?? ((o) => runStart({ instance: o.instance, dev: o.dev, foreground: false })))({ instance: paths.instanceId, dev: options.dev ?? false });
}

export function registerOnboardCommand(program: Command): void {
  // What a background service runs, with no service around it. The install test starts this copy.
  program.command("install-managed", { hidden: true }).action(() => {
    const paths = currentPaths(program.opts<{ instance?: string }>().instance);
    console.log(`Installed flywheel ${installManagedCli(paths, { version: VERSION, packageRoot: packageRoot() }).version} at ${paths.managedCli}`);
  });
  program
    .command("onboard")
    .description("Set up this computer: embedded database, the memory service you choose, generated secrets, background service, and the browser on the wizard")
    .option("-y, --yes", "accept every default without asking", false)
    .option("--no-service", "do not install the login-start background service")
    .option("--no-browser", "do not open the browser")
    .option("--media", "also install the standalone media toolkit on this host", false)
    .option("--no-media", "leave software provisioning to installed catalog packages")
    .option("--no-start", "configure only; do not start")
    .option("--dev", "developer mode: workspace sources with hot reload, no service", false)
    .option("--public-url <url>", "the address people use to reach this instance, when a proxy serves it")
    .action(async (opts: { yes: boolean; service: boolean; browser: boolean; media: boolean; start: boolean; dev: boolean; publicUrl?: string }) => {
      // The developer stack has its own instance, so it never shares a directory with a real install.
      const instanceId = resolveInstanceId(process.env, program.opts<{ instance?: string }>().instance ?? (opts.dev ? "dev" : undefined));
      if (!opts.dev) {
        const paths = currentPaths(instanceId);
        ensureManagedCli(paths, console.log);
        addLauncherToPath(paths.bin, process.env, console.log);
      }
      process.env.PATH = await harnessPath(realExec);
      await runOnboard({ instanceId, yes: opts.yes, service: opts.service, browser: opts.browser, media: opts.media, start: opts.start, dev: opts.dev, publicUrl: opts.publicUrl, env: process.env });
    });
}
