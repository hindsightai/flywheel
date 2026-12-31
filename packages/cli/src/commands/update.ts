import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as p from "@clack/prompts";
import { InvalidArgumentError, Option, type Command } from "commander";
import pc from "picocolors";
import { browserImage, pullBrowserImage, relayToken, runBrowserContainer, seccompProfile } from "../browser-container";
import { ensureBrowser } from "../browser-install";
import { ensureCodexSandbox } from "../codex-sandbox";
import { ensureMedia } from "../media-install";
import { readConfig, writeConfig, type InstanceConfig } from "../config";
import { reportHarnesses } from "./harness";
import { withAccessToken } from "./access-token";
import { realExec, type Exec } from "../exec";
import { currentPaths, type InstancePaths } from "../home";
import { assertBackupSpace, pruneBackups, restoreBackup, takeBackup, type BackupDeps, type UpgradeBackup } from "../instance-backup";
import { activateManagedCli, npmInstallIn, pruneManagedCli, readManifest, stageManagedCli } from "../managed-install";
import { readPid } from "../pid";
import { checkChannel, download, notesOf, type Channel, type ChannelCheck } from "../registry";
import { CommandService, detectServiceManager, type ServiceManager } from "../service-manager";
import { apiUrlOf, assertOneInstance, drainAndWait, endDrain, realClock, startDrain, waitForDatabasesDown, waitHealthy, type Clock, type Fetch, type Health } from "../upgrade-steps";
import { browserRepositoryOf, compareVersions, MEMORY, memoryReleaseOf, PACKAGE_NAME, VERSION, type MemoryRelease } from "../version";

/**
 * What `update` and `rollback` need of a service manager. `exited` gives a reason when the started process is gone
 * and nothing starts it again, so the health check stops waiting.
 */
export type ServiceControl = Pick<ServiceManager, "name" | "status" | "start" | "stop"> & { exited?: (() => Promise<string | null>) | undefined };

export interface UpdateDeps {
  rehearse?: (backup: string, migrations: string) => Promise<void>;
  paths?: InstancePaths | undefined;
  exec?: Exec | undefined;
  say?: ((line: string) => void) | undefined;
  /** The home that holds `~/.pg0` and the service definitions. */
  userHome?: string | undefined;
  fetch?: Fetch | undefined;
  clock?: Clock | undefined;
  confirm?: ((question: string) => Promise<boolean>) | undefined;
  /** Null when this machine has no service manager. Found from the platform when not given. */
  manager?: ServiceControl | null | undefined;
  /** Whether an instance in this home has a service. Found from the platform when not given. */
  serviceInstalled?: ((instanceId: string) => Promise<boolean>) | undefined;
  /** Whether `start` runs this instance in a terminal. */
  supervisorRunning?: (() => boolean) | undefined;
  installDependencies?: ((dir: string) => void) | undefined;
  freeBytes?: ((dir: string) => number) | undefined;
  copy?: ((from: string, to: string) => void) | undefined;
  /** Where SIGINT and SIGTERM come from. */
  signals?: Pick<NodeJS.EventEmitter, "on" | "off"> | undefined;
  exit?: ((code: number) => void) | undefined;
  /** Finds the browser's seccomp profile. `dir` names the `dist` of the version to prefer. */
  seccompProfile?: ((dir?: string) => string) | undefined;
  /** The browser step. It finds a browser, or downloads Chrome for Testing. It never throws. */
  ensureBrowser?: ((paths: InstancePaths, o: { exec: Exec; say: (line: string) => void; interactive: boolean; env: NodeJS.ProcessEnv }) => Promise<unknown>) | undefined;
  ensureMedia?: ((paths: InstancePaths, o: { exec: Exec; say: (line: string) => void; interactive: boolean; env: NodeJS.ProcessEnv }) => Promise<unknown>) | undefined;
}

function sayNoAccess(say: (line: string) => void): void {
  say(`npm could not read ${PACKAGE_NAME} from the configured registry.`);
  say(`Check the public package with npm view ${PACKAGE_NAME} dist-tags --registry=https://registry.npmjs.org`);
}

type FailedCheck = Exclude<ChannelCheck, { version: string } | { problem: "no-version" }>;

/** Why the check of this channel gave no answer: registry access guidance, or npm's own error. */
function sayCheckProblem(say: (line: string) => void, check: FailedCheck, channel: Channel): void {
  if (check.problem === "no-access") return sayNoAccess(say);
  say(`The check for a new version on the ${channel} channel failed.`);
  say(check.reason);
  if (check.offline) say("npm could not reach the package registry. Check that this machine is online, then try again.");
}

/**
 * The channel of this instance has no version, so this asks the other channel once and says what it has. It never
 * changes the channel. The person does that with the command it gives.
 */
async function sayOtherChannel(exec: Exec, say: (line: string) => void, channel: Channel): Promise<void> {
  const other: Channel = channel === "latest" ? "next" : "latest";
  const check = await checkChannel(exec, other);
  if (check.version !== null) {
    say(`There is no version on the ${channel} channel yet. The ${other} channel has ${check.version}.`);
    say(`To install it, run ${pc.cyan(`flywheel update --channel ${other}`)}. Later updates then come from the ${other} channel too.`);
  } else if (check.problem === "no-version") {
    say("No version of Flywheel is published yet. The latest channel and the next channel are both empty.");
  } else {
    say(`There is no version on the ${channel} channel yet.`);
    sayCheckProblem(say, check, other);
  }
}

export interface UpdateOptions {
  instance?: string | undefined;
  check: boolean;
  channel?: Channel | undefined;
  media?: boolean | undefined;
  /** Do not ask before the update. */
  yes?: boolean | undefined;
  /** False: stop without waiting for running work. */
  wait?: boolean | undefined;
  waitMinutes?: number | undefined;
  /** Take no backup. An external database needs it, because this command cannot copy one. */
  skipBackup?: boolean | undefined;
  /** Install this package tarball. No registry is asked. The upgrade test uses it. */
  fromTarball?: string | undefined;
  /** The shell command that starts Flywheel, for a machine with no service manager. See `withRestartCommand`. */
  restartCommand?: string | undefined;
}

export interface UpdateResult {
  installed: string | null;
  latest: string | null;
  current: string;
  /** True when the new version failed and the old one runs again on the backup. */
  restored?: boolean | undefined;
  /** Set when the command must exit non-zero. A script reads it. */
  exitCode?: number | undefined;
}

/** The version in a package spec or an image name: `hindsight-api==1.0.0` and `…/hindsight:1.0.0` are both `1.0.0`. */
export function memoryVersion(value: string): string {
  return value.match(/(?:==|:)([^=:/]+)$/)?.[1] ?? value;
}

/**
 * The config for the new release's memory service. A value that equals the old release's own value moves to the new
 * release's value. So does a value that `rollback --keep-data` kept from a newer release. A value the person set by
 * hand stays. A config with no image follows the release, so it moves.
 */
export function moveMemoryService(config: InstanceConfig, from: MemoryRelease, to: MemoryRelease | null): { config: InstanceConfig; lines: string[] } {
  const memory = config.hindsight;
  // A memory service on another computer, or a simulated one, has no package or image of this release.
  if (!to || memory.mode !== "managed") return { config, lines: [] };
  const lines: string[] = [];
  const say = (line: string) => void (lines.includes(line) || lines.push(line));
  const kept = memory.keptFromRelease;
  const move = (now: string | undefined, release: string, next: string, keptValue: string | undefined): string | undefined => {
    // A kept value is the value of a release, and moves as one.
    const old = keptValue !== undefined && now === keptValue ? keptValue : release;
    if (old === next) return now;
    if (now === undefined || now === old) {
      say(`The memory service moves from ${memoryVersion(old)} to ${memoryVersion(next)}.`);
      return next;
    }
    if (now !== next) say(`You set the memory service to ${now} by hand, so it stays. This release uses ${next}.`);
    return now;
  };
  const pkg = move(memory.package, from.memoryPackage, to.memoryPackage, kept?.package)!;
  const image = move(memory.image, from.memoryImage, to.memoryImage, kept?.image);
  // The mark stays only for a kept value that did not move.
  const stillKept = { ...(kept?.package !== undefined && kept.package === pkg ? { package: pkg } : {}), ...(kept?.image !== undefined && kept.image === image ? { image } : {}) };
  const { keptFromRelease: _kept, ...hindsight } = memory;
  return { config: { ...config, hindsight: { ...hindsight, package: pkg, ...(image === undefined ? {} : { image }), ...(Object.keys(stillKept).length > 0 ? { keptFromRelease: stillKept } : {}) } }, lines };
}

/**
 * The deps for a machine with no service manager, such as a CI runner. The restart command starts the instance, and
 * the pid file names the process to stop. Only this instance counts as an instance with a service. With no command,
 * the deps do not change.
 */
export function withRestartCommand(paths: InstancePaths, command: string | undefined, deps: UpdateDeps): UpdateDeps {
  if (command === undefined) return deps;
  const ports = () => {
    const config = readConfig(paths);
    return config ? [config.server.port, config.web.port] : [];
  };
  const manager = new CommandService({ command, pidOf: () => readPid(paths), exec: deps.exec ?? realExec, clock: deps.clock, ports });
  return { ...deps, manager, serviceInstalled: async (instanceId) => instanceId === paths.instanceId };
}

/** The version and the release notes in the package.json of a local package tarball. */
export async function readTarball(exec: Exec, file: string): Promise<{ version: string; notes: string[] | null }> {
  if (!existsSync(file)) throw new Error(`There is no file at ${file}.`);
  const r = await exec("tar", ["-xzOf", file, "package/package.json"], { timeoutMs: 120_000 });
  if (r.code !== 0) throw new Error(`Could not read package/package.json in ${file}: ${r.stderr.trim().split("\n").pop() ?? "unknown error"}`);
  let manifest: { version?: unknown; releaseNotes?: unknown };
  try {
    manifest = JSON.parse(r.stdout) as typeof manifest;
  } catch {
    throw new Error(`The package.json in ${file} is not JSON.`);
  }
  const version = manifest.version;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+(-next\.\d+)?$/.test(version)) throw new Error(`${file} holds no version that update can compare.`);
  const notes = Array.isArray(manifest.releaseNotes) && manifest.releaseNotes.every((n) => typeof n === "string") ? (manifest.releaseNotes as string[]) : null;
  return { version, notes };
}

/** `--wait-minutes`: a positive whole number. Anything else would make the wait end at once or never. */
export function positiveMinutes(value: string): number {
  if (!/^\d+$/.test(value) || Number(value) < 1) throw new InvalidArgumentError("Give the minutes as a positive whole number, such as 30.");
  return Number(value);
}

/**
 * Whether the person can be asked. Without a terminal and without `--yes`, nobody can answer, so the command says so
 * and fails.
 */
export function cannotAsk(yes: boolean | undefined, deps: UpdateDeps, say: (line: string) => void, command: string): boolean {
  if (yes || deps.confirm || process.stdin.isTTY) return false;
  say(`There is no terminal to ask in. To ${command} without the question, run it again with --yes.`);
  return true;
}

/** The person's yes. Without a terminal there is no one to ask, so the answer is no. */
export async function askInTerminal(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const answer = await p.confirm({ message: question, initialValue: true });
  return !p.isCancel(answer) && answer === true;
}

/** What `update` and `rollback` both need to move a service from one version to another. */
export interface UpgradeContext {
  paths: InstancePaths;
  config: InstanceConfig;
  exec: Exec;
  say: (line: string) => void;
  userHome: string;
  fetch: Fetch;
  clock: Clock;
  backup: BackupDeps;
  signals: Pick<NodeJS.EventEmitter, "on" | "off">;
  exit: (code: number) => void;
  seccomp: (dir?: string) => string;
}

export function upgradeContext(paths: InstancePaths, config: InstanceConfig, deps: UpdateDeps): UpgradeContext {
  const exec = deps.exec ?? realExec;
  const userHome = deps.userHome ?? process.env.HOME ?? "";
  const say = deps.say ?? ((line: string) => console.log(line));
  return {
    paths,
    config,
    exec,
    say,
    userHome,
    fetch: withAccessToken(paths, deps.fetch ?? ((url, init) => fetch(url, init))),
    clock: deps.clock ?? realClock,
    backup: { userHome, exec, freeBytes: deps.freeBytes, copy: deps.copy, warn: say },
    signals: deps.signals ?? process,
    exit: deps.exit ?? ((code) => process.exit(code)),
    seccomp: deps.seccompProfile ?? seccompProfile,
  };
}

export async function managerFor(paths: InstancePaths, deps: UpdateDeps, exec: Exec): Promise<ServiceControl | null> {
  if (deps.manager !== undefined) return deps.manager;
  return detectServiceManager({ instanceId: paths.instanceId, userHome: deps.userHome ?? process.env.HOME ?? "", cli: paths.managedCli, flywheelHome: paths.home, logDir: paths.logs, exec });
}

/** Whether an instance has a service: the platform's own service manager answers, unless a test does. */
export function serviceInstalledFor(paths: InstancePaths, deps: UpdateDeps, exec: Exec): (instanceId: string) => Promise<boolean> {
  return (
    deps.serviceInstalled ??
    (async (instanceId) => {
      const manager = await detectServiceManager({ instanceId, userHome: deps.userHome ?? process.env.HOME ?? "", cli: paths.managedCli, flywheelHome: paths.home, logDir: paths.logs, exec });
      return manager ? (await manager.status()).installed : false;
    })
  );
}

const HEALTH_LIMIT_MS = 5 * 60_000;
const DATABASES_LIMIT_MS = 2 * 60_000;

/** The log a failed start writes its reason to. */
export const serverLog = (paths: InstancePaths) => join(paths.logs, "server.log");

/**
 * Finds the newest version on the channel and installs it. The order is spec 4.6. The download and the install of
 * its dependencies finish first, so a failure there changes nothing. Then new work waits, running work finishes,
 * the service stops, and both databases are backed up. Then the shim moves and the service starts. When the new
 * version is not healthy, the backup comes back and the old version starts again.
 */
export async function runUpdate(options: UpdateOptions, given: UpdateDeps = {}): Promise<UpdateResult> {
  const exec = given.exec ?? realExec;
  const say = given.say ?? ((line: string) => console.log(line));
  const paths: InstancePaths = given.paths ?? currentPaths(options.instance);
  const deps = withRestartCommand(paths, options.restartCommand, given);
  const manifest = readManifest(paths);
  const current = manifest?.version ?? VERSION;
  const onDisk = readConfig(paths);
  // A channel on the command line is the person's choice from now on. Later updates with no flag follow it. Every
  // config.json that this update writes later starts from `config`, so `config` holds the channel too.
  const config = options.channel && onDisk && onDisk.release?.channel !== options.channel ? { ...onDisk, release: { channel: options.channel } } : onDisk;
  if (config && config !== onDisk) writeConfig(paths, config);
  // With no flag and no saved channel, the installed version says which channel it came from. A version such as
  // 0.1.1-next.138 was published on the next channel.
  const channel: Channel = options.channel ?? config?.release?.channel ?? (current.includes("-next.") ? "next" : "latest");
  const tarball = options.fromTarball === undefined ? null : resolve(options.fromTarball);
  const local = tarball === null ? null : await readTarball(exec, tarball);
  let latest: string;
  if (local) {
    latest = local.version;
    if (compareVersions(latest, current) <= 0) {
      say(`${tarball} holds ${latest}. Flywheel ${current} is the same or newer, so nothing changed.`);
      return { installed: null, latest, current };
    }
  } else {
    const check = await checkChannel(exec, channel);
    if (check.version === null) {
      if (check.problem === "no-version") await sayOtherChannel(exec, say, channel);
      else sayCheckProblem(say, check, channel);
      return { installed: null, latest: null, current, exitCode: 1 };
    }
    latest = check.version;
  }
  if (compareVersions(latest, current) <= 0) {
    say(`Flywheel ${current} is the newest version on the ${channel} channel.`);
    if (compareVersions(latest, current) < 0) say(`The ${channel} channel has ${latest}, which is older. To go back to the version before this one, run ${pc.cyan("flywheel rollback")}.`);
    return { installed: null, latest, current };
  }
  if (options.check) {
    say(`Flywheel ${latest} is available. You have ${current}. Install it with ${pc.cyan("flywheel update")}.`);
    return { installed: null, latest, current };
  }
  if (!config) throw new Error(`There is no ${paths.config}. Run \`flywheel onboard\` first.`);
  if (config.database.mode === "external" && !options.skipBackup) {
    throw new Error("Your database is external, so update cannot back it up. Back it up yourself, then run the update again with --skip-backup.");
  }
  await assertOneInstance(paths.home, serviceInstalledFor(paths, deps, exec));

  say(`Flywheel ${latest} is available. You have ${current}.`);
  const notes = local ? local.notes : await notesOf(exec, latest);
  if (notes && notes.length > 0) {
    say("What changes:");
    for (const note of notes) say(`  ${note}`);
  }
  if (cannotAsk(options.yes, deps, say, "update")) return { installed: null, latest, current, exitCode: 1 };
  if (!options.yes && !(await (deps.confirm ?? askInTerminal)(`Install ${latest} now?`))) {
    say("Nothing changed. To install without the question, run the update with --yes.");
    return { installed: null, latest, current };
  }

  const staging = mkdtempSync(join(tmpdir(), "flywheel-update-"));
  let nextBrowser: string | null = null;
  let nextMemory: MemoryRelease | null = null;
  let preflight: ((backup: UpgradeBackup) => Promise<void>) | undefined;
  try {
    say(tarball ? `Unpacking ${tarball}` : `Downloading ${latest}`);
    const file = tarball ?? (await download(exec, latest, staging));
    if ((await exec("tar", ["-xzf", file], { cwd: staging, timeoutMs: 120_000 })).code !== 0) throw new Error(tarball ? `Could not unpack ${tarball}` : "Could not unpack the download");
    stageManagedCli(paths, { version: latest, packageRoot: join(staging, "package"), installDependencies: deps.installDependencies ?? npmInstallIn });
    const metadata = JSON.parse(readFileSync(join(staging, "package", "package.json"), "utf8"));
    const floor = metadata.flywheel?.contractSince;
    if (floor !== undefined && compareVersions(floor, current) > 0) {
      if (config.database.mode === "external") {
        say("This release changes database compatibility. Rehearse the migrations on a restored external backup before proceeding.");
      } else {
        if (options.skipBackup) throw new Error("This schema change requires a backup and migration rehearsal. Remove --skip-backup.");
        preflight = async backup => {
          say("Testing the new migrations on a disposable copy of your backup");
          const rehearse = deps.rehearse ?? (await import("../migrate")).rehearseMigrations;
          await rehearse(backup.dir, join(paths.home, "lib", latest, "dist", "migrations"));
        };
      }
    }
    nextMemory = memoryReleaseOf(metadata);
    if (config.browser) nextBrowser = browserImage(latest, browserRepositoryOf(metadata));
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  // The browser image downloads now too, so a failed pull stops nothing.
  if (nextBrowser) {
    say(`Downloading ${nextBrowser}`);
    await pullBrowserImage(exec, nextBrowser);
  }
  await ensureCodexSandbox(exec, say);
  // Before the restart, so the new server finds the browser when it starts. A browser that fails stops nothing.
  await (deps.ensureBrowser ?? ensureBrowser)(paths, { exec, say, interactive: !options.yes && Boolean(process.stdin.isTTY && process.stdout.isTTY), env: process.env });
  if (options.media === true) {
    await (deps.ensureMedia ?? ensureMedia)(paths, { exec, say, interactive: !options.yes && Boolean(process.stdin.isTTY && process.stdout.isTTY), env: process.env });
  }
  // The new value goes into config.json with the shim swap. The backup is taken before it, so a restore brings the
  // old value back.
  const memory = moveMemoryService(config, MEMORY, nextMemory);
  for (const line of memory.lines) say(line);
  const configForTo = nextBrowser ? { ...memory.config, browser: { image: nextBrowser } } : memory.config;
  const ctx = upgradeContext(paths, config, deps);
  const moveBrowser = nextBrowser ? () => replaceBrowser(ctx, latest, configForTo) : undefined;

  const manager = await managerFor(paths, deps, exec);
  const status = manager ? await manager.status() : null;
  if (!manager || !status?.installed) {
    // `start` runs this instance in a terminal, or nothing runs it. Only its own process can stop it.
    const running = (deps.supervisorRunning ?? (() => readPid(paths) !== null))();
    if (running) {
      if (preflight) throw new Error("Stop Flywheel before updating so the database can be backed up and tested.");
      say("No backup was taken, because the database runs. To get a backup, stop Flywheel before the update.");
    } else if (!options.skipBackup) {
      const saved = await takeBackup(paths, config, current, { ...ctx.backup, announce: (dir) => say(`Backing up your data to ${dir}`) });
      await preflight?.(saved);
    }
    // The old version still runs, and the server of the new one has not started yet. So a browser waits for the restart.
    const waitBrowser = running && nextBrowser !== null;
    writeConfig(paths, waitBrowser ? { ...configForTo, browser: config.browser! } : configForTo);
    activateManagedCli(paths, latest);
    if (waitBrowser) say(`After the restart, run \`flywheel browser start\` to move the browser to ${latest}.`);
    else await moveBrowser?.();
    pruneManagedCli(paths, 3);
    await pruneBackups(paths, 3, ctx.backup);
    say("The worker will check installed harnesses and their model choices when the new version starts.");
    say(`Installed ${latest}. To run it, ${running ? "stop Flywheel and start it again" : "start Flywheel"}: ${pc.cyan("flywheel start")}.`);
    return { installed: latest, latest, current };
  }

  const outcome = await swapVersion(ctx, manager, {
    from: current,
    to: latest,
    active: status.active,
    wait: options.wait !== false,
    waitMs: (options.waitMinutes ?? 30) * 60_000,
    backup: !options.skipBackup,
    preflight,
    previousOfFrom: manifest?.previous ?? null,
    configForTo,
    afterHealthy: moveBrowser,
    command: "update",
  });
  if (outcome === "running") {
    say("Workers check installed harnesses and model choices on upgrade.");
    await reportHarnesses(apiUrlOf(configForTo), ctx.fetch, say).catch(() =>
      say("Harness status is unavailable. Run flywheel harness status once the workers are online."));
  }
  return { installed: outcome === "running" ? latest : null, latest, current, ...(outcome === "restored" ? { restored: true, exitCode: 1 } : {}) };
}

/**
 * Moves a service from one installed version to another, for `update` and `rollback`. It drains and waits, stops,
 * waits for both databases, and backs up. A rollback then restores `restoreTo`. Then it points the shim at `to`,
 * starts, and checks health. A failure before the shim moves starts `from` again. When `to` is not healthy, the
 * backup comes back and `from` starts again. Every failure ends with a version that can run, or with the command
 * that finishes the work.
 */
export async function swapVersion(
  ctx: UpgradeContext,
  manager: ServiceControl,
  o: {
    from: string;
    to: string;
    /** Whether the service runs now. A stopped service has no work to wait for. */
    active: boolean;
    wait: boolean;
    waitMs: number;
    backup: boolean;
    preflight?: ((backup: UpgradeBackup) => Promise<void>) | undefined;
    /** The `previous` of the manifest before the swap, so a failed swap leaves the manifest as it was. */
    previousOfFrom: string | null;
    /** The `previous` to record for `to`. Not given: `from`. */
    previousOfTo?: string | null | undefined;
    restoreTo?: UpgradeBackup | undefined;
    /** The config.json for `to`. It is written with the shim swap, and the old one comes back on a failure. */
    configForTo?: InstanceConfig | undefined;
    /** Runs when `to` is healthy, before new work starts again. */
    afterHealthy?: (() => Promise<void>) | undefined;
    command: "update" | "rollback";
  },
): Promise<"running" | "restored"> {
  const { paths, config, say, clock } = ctx;
  const apiUrl = apiUrlOf(config);
  const gone = manager.exited ? () => manager.exited!() : undefined;
  const health = (version: string, at: InstanceConfig) => waitHealthy(at, { fetch: ctx.fetch, limitMs: HEALTH_LIMIT_MS, version, gone, ...clock });
  const databasesDown = (at: InstanceConfig) => waitForDatabasesDown(paths, at, { userHome: ctx.userHome, exec: ctx.exec, limitMs: DATABASES_LIMIT_MS, ...clock });
  // The space is known before anything stops.
  if (o.backup) await assertBackupSpace(paths, config, ctx.backup);
  // `draining`: the drain was asked for. `drained`: it is on. `drainAndWait` ends its own drain when it fails.
  let draining = false;
  let drained = false;
  let stopped = false;
  let moved = false;
  let backup: UpgradeBackup | null = null;

  // An interrupt while new work waits must not leave the drain on with nobody to end it.
  let interrupted = false;
  const onSignal = () => {
    if (interrupted) return;
    interrupted = true;
    void (async () => {
      if (!stopped) {
        if (draining) await endDrainWhenUp(ctx);
        say(`The ${o.command} stopped. Nothing changed, and new work starts again.`);
      } else {
        say(`The ${o.command} stopped after Flywheel stopped.${backup ? ` Your backup is in ${backup.dir}.` : ""}`);
        if (!moved) say(`To start ${o.from} again, run \`flywheel service start\`.`);
        // A rollback moves the shim with no previous version, so a second rollback has nowhere to go.
        else if (o.command === "rollback") say(`${o.to} is in place. To start it, run \`flywheel service start\`. To return to ${o.from}, run \`flywheel update\`.`);
        else say(`To go back to ${o.from}, run \`flywheel rollback\`.`);
      }
      ctx.exit(130);
    })();
  };
  ctx.signals.on("SIGINT", onSignal);
  ctx.signals.on("SIGTERM", onSignal);
  try {
    try {
      if (o.active) {
        draining = true;
        if (o.wait) {
          await drainAndWait({
            apiUrl,
            fetch: ctx.fetch,
            limitMs: o.waitMs,
            onCount: (runs) => say(`Waiting for ${runs} agent ${runs === 1 ? "run" : "runs"} to finish. New work waits until the ${o.command} is done.`),
            ...clock,
          });
        } else {
          await startDrain(apiUrl, ctx.fetch);
          // Boot recovery fails each run that a stop cut off. It retries the run once.
          say(`Running work stops now. Each run that stops fails, and ${o.to} tries it once more.`);
        }
        drained = true;
      } else {
        say(`Flywheel was stopped. The ${o.command} starts it.`);
      }
      say("Stopping Flywheel");
      stopped = true;
      await manager.stop();
      await databasesDown(config);
      if (o.backup) backup = await takeBackup(paths, config, o.from, { ...ctx.backup, announce: (dir) => say(`Backing up your data to ${dir}`) });
      if (backup) await o.preflight?.(backup);
      if (o.restoreTo) {
        await restoreBackup(paths, config, o.restoreTo, ctx.backup);
        // The channel is the person's choice now, whatever the old config.json said.
        const restored = readConfig(paths);
        if (restored && config.release) writeConfig(paths, { ...restored, release: config.release });
      }
    } catch (err) {
      // The shim did not move, so the version that ran before starts again. A service that never stopped is left
      // alone. The drain ends only once the server answers, or the call would go nowhere.
      if (stopped && o.active) {
        await manager.start().catch(() => undefined);
        await health(o.from, config);
      }
      if (drained) await endDrainWhenUp(ctx);
      throw err;
    }

    const live = readConfig(paths) ?? config;
    if (o.configForTo) writeConfig(paths, o.configForTo);
    activateManagedCli(paths, o.to, o.previousOfTo === undefined ? {} : { previous: o.previousOfTo });
    moved = true;
    const configOfTo = o.configForTo ?? live;
    say(`Starting ${o.to}`);
    const started = await startAndCheck(manager, () => health(o.to, configOfTo));
    if (started.ok) {
      // A failure here leaves `to` running, and new work must start again.
      await o.afterHealthy?.().catch((err: unknown) => say(err instanceof Error ? err.message : String(err)));
      await endDrainWhenUp(ctx);
      pruneManagedCli(paths, 3);
      await pruneBackups(paths, 3, ctx.backup);
      say(`Flywheel ${o.to} is running. Your agents start work again now.`);
      return "running";
    }

    say(`${o.to} did not start: ${started.reason}`);
    say(backup ? `Restoring your data from the backup, and starting ${o.from}` : `There is no backup to restore. Starting ${o.from} on the data as it is now`);
    try {
      await manager.stop();
      await databasesDown(configOfTo);
      if (backup) await restoreBackup(paths, config, backup, ctx.backup);
      else writeConfig(paths, config);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      say(`The restore did not finish: ${reason}`);
      if (backup) say(`Your backup is in ${backup.dir}. Run \`flywheel rollback\` to try the restore again.`);
      if (drained) await endDrainWhenUp(ctx);
      throw new Error(`${o.to} did not start, and the restore did not finish: ${reason}. The log is at ${serverLog(paths)}.`);
    }
    activateManagedCli(paths, o.from, { previous: o.previousOfFrom });
    moved = false;
    const again = await startAndCheck(manager, () => health(o.from, config));
    // The restored database holds the drain, because the backup was taken during it. The old version admits no work
    // until it ends.
    await endDrainWhenUp(ctx);
    if (!again.ok) throw new Error(`${o.from} did not start either: ${again.reason}. The log is at ${serverLog(paths)}.`);
    say(`Flywheel ${o.from} is running again. ${backup ? "Nothing was lost. " : ""}The log is at ${serverLog(paths)}.`);
    return "restored";
  } finally {
    ctx.signals.off("SIGINT", onSignal);
    ctx.signals.off("SIGTERM", onSignal);
  }
}

/** Starts the service and waits for health. A start that throws is a failed start, with its message as the reason. */
async function startAndCheck(manager: ServiceControl, check: () => Promise<Health>): Promise<Health> {
  try {
    await manager.start();
  } catch (err) {
    return { ok: false, reason: `the service did not start: ${err instanceof Error ? err.message : String(err)}` };
  }
  return check();
}

/**
 * Replaces the browser container with the image that `config` names. The token stays, so the server's `.env` stays
 * right. When the new container does not start, the old image starts again, and `config.json` names it. A config
 * with no browser keeps the browser that runs.
 */
export async function replaceBrowser(ctx: UpgradeContext, version: string, config: InstanceConfig): Promise<void> {
  const { paths, exec, say } = ctx;
  const from = ctx.config.browser?.image;
  const to = config.browser?.image;
  if (!from) return;
  if (!to) {
    writeConfig(paths, { ...config, browser: { image: from } });
    say(`The backup names no browser, so the browser from ${from} keeps running.`);
    return;
  }
  if (from === to) return;
  const token = relayToken(paths);
  if (!token) {
    say(`The browser stays on ${from}, because ${paths.envFile} has no FLYWHEEL_BROWSER_RELAY_TOKEN. Run ${pc.cyan("flywheel browser start")} to start it again.`);
    writeConfig(paths, { ...config, browser: { image: from } });
    return;
  }
  const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));
  say(`Starting the browser from ${to}`);
  try {
    await runBrowserContainer(exec, config, to, { token, seccomp: ctx.seccomp(join(paths.home, "lib", version, "dist")) });
    return;
  } catch (err) {
    say(`${reason(err)}. The browser from ${from} starts again.`);
  }
  try {
    await runBrowserContainer(exec, config, from, { token, seccomp: ctx.seccomp() });
  } catch (err) {
    say(`${reason(err)}. Run ${pc.cyan("flywheel browser start")} to start the browser.`);
  }
  writeConfig(paths, { ...config, browser: { image: from } });
}

/** Ends the drain. When the server does not answer, the drain stays, and the person hears how to end it. */
async function endDrainWhenUp(ctx: UpgradeContext): Promise<void> {
  try {
    await endDrain(apiUrlOf(ctx.config), ctx.fetch);
  } catch {
    ctx.say("New work still waits. When Flywheel runs again, end the pause on the instance settings page.");
  }
}

/** Hidden: a machine with no service manager, such as a CI runner, names the command that starts Flywheel. */
export function restartCommandOption(): Option {
  return new Option("--restart-command <command>", "start Flywheel with this shell command, which must return once it runs in the background").hideHelp();
}

export function registerUpdateCommand(program: Command): void {
  program
    .command("update")
    .description("Install the newest version: finish running work, back up your data, and restart on the new version")
    .option("--check", "only say whether there is a new version", false)
    .addOption(new Option("--channel <channel>", "follow this channel from now on").choices(["latest", "next"]))
    .option("-y, --yes", "do not ask before the update", false)
    .option("--media", "also install the standalone media toolkit on this host", false)
    .option("--no-media", "leave software provisioning to installed catalog packages")
    .option("--no-wait", "stop without waiting for running work")
    .option("--wait-minutes <minutes>", "how long to wait for running work", positiveMinutes, 30)
    .option("--skip-backup", "take no backup (an external database needs this)", false)
    .addOption(new Option("--from-tarball <path>", "install this package tarball, and ask no registry").hideHelp())
    .addOption(restartCommandOption())
    .action(async (opts: { check: boolean; media: boolean; channel?: Channel; yes: boolean; wait: boolean; waitMinutes: number; skipBackup: boolean; fromTarball?: string; restartCommand?: string }) => {
      const result = await runUpdate({ instance: program.opts<{ instance?: string }>().instance, check: opts.check, media: opts.media, channel: opts.channel, yes: opts.yes, wait: opts.wait, waitMinutes: opts.waitMinutes, skipBackup: opts.skipBackup, fromTarball: opts.fromTarball, restartCommand: opts.restartCommand });
      if (result.exitCode) process.exitCode = result.exitCode;
    });
}
