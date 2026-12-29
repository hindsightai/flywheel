import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { realExec, type Exec } from "./exec";
import { isPortFree as isPortFreeOnHost } from "./ports";

/** `command`: no service manager runs the instance, and a restart command starts it (`update --restart-command`). */
export type ServicePlatform = "launchd" | "systemd" | "command";
export interface ServiceStatus {
  platform: ServicePlatform;
  name: string;
  installed: boolean;
  active: boolean;
  pid: number | null;
  definitionPath: string;
}
export interface ServiceManagerInput {
  instanceId: string;
  userHome: string;
  cli: string;
  flywheelHome: string;
  logDir: string;
  exec?: Exec | undefined;
  uid?: number | undefined;
}

/** How long a stop may take. The definitions give the service 60 seconds to exit, so this leaves room. */
export const STOP_TIMEOUT_MS = 90_000;

/** The last line a failed command printed, for the message a person reads. */
function lastLine(r: { stdout: string; stderr: string }): string {
  return (r.stderr.trim() || r.stdout.trim()).split("\n").pop() ?? "unknown error";
}

export const launchdLabel = (instanceId: string) => `io.hindsightai.flywheel.${instanceId}`;
export const systemdUnitName = (instanceId: string) => `flywheel-${instanceId}.service`;

const xml = (v: string) => v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const sd = (v: string) => {
  if (/[\r\n]/.test(v)) throw new Error("service values must be single-line");
  return v.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%").replaceAll("$", "$$");
};

export function renderLaunchdPlist(i: { instanceId: string; cli: string; home: string; path: string; logDir: string }): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(launchdLabel(i.instanceId))}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(i.cli)}</string><string>start</string><string>--instance</string><string>${xml(i.instanceId)}</string><string>--foreground</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>FLYWHEEL_HOME</key><string>${xml(i.home)}</string>
    <key>FLYWHEEL_INSTANCE</key><string>${xml(i.instanceId)}</string>
    <key>FLYWHEEL_SERVICE_MANAGED</key><string>1</string>
    <key>PATH</key><string>${xml(i.path)}</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>ExitTimeOut</key><integer>60</integer>
  <key>StandardOutPath</key><string>${xml(join(i.logDir, "service.log"))}</string>
  <key>StandardErrorPath</key><string>${xml(join(i.logDir, "service.log"))}</string>
</dict>
</plist>
`;
}

export function renderSystemdUnit(i: { instanceId: string; cli: string; home: string; path: string; logDir: string }): string {
  return `[Unit]
Description=Flywheel (${sd(i.instanceId)})
After=network.target
StartLimitIntervalSec=60
StartLimitBurst=5

[Service]
Type=simple
ExecStart="${sd(i.cli)}" start --instance "${sd(i.instanceId)}" --foreground
Environment="FLYWHEEL_HOME=${sd(i.home)}"
Environment="FLYWHEEL_INSTANCE=${sd(i.instanceId)}"
Environment="FLYWHEEL_SERVICE_MANAGED=1"
Environment="PATH=${sd(i.path)}"
WorkingDirectory=%h
Restart=always
RestartSec=5
TimeoutStopSec=60

[Install]
WantedBy=default.target
`;
}

function writeIfChanged(file: string, content: string): boolean {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  try {
    if (readFileSync(file, "utf8") === content) return false;
  } catch {
    /* new file */
  }
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, content, { mode: 0o644 });
  renameSync(tmp, file);
  return true;
}

/** npm can create its bin directory after the login shell built PATH. Keep it through installation. */
export async function harnessPath(exec: Exec, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  if (process.platform === "win32") return env.PATH ?? "";
  const result = await exec("npm", ["prefix", "-g"], { timeoutMs: 5000 });
  const prefix = result.stdout.trim();
  const dirs = new Set((env.PATH ?? "").split(":").filter(Boolean));
  if (result.code === 0 && isAbsolute(prefix) && !/[:\r\n]/.test(prefix)) dirs.add(join(prefix, "bin"));
  if (env.HOME) dirs.add(join(env.HOME, ".local", "bin"));
  return [...dirs].join(":");
}

/**
 * PATH for the service: the user's current PATH (so `claude`, `codex`, `uv` resolve as in their shell) plus the
 * standard directories. Entries are resolved to their real path and deduplicated, which replaces transient per-shell
 * directories (fnm's `fnm_multishells/<pid>_<ts>/bin`, gone when that shell exits) with the stable directory they
 * point at, and drops directories that no longer exist. A project's `node_modules/.bin` is dropped too: it is on PATH
 * only because the command was run from a checkout, and a service that outlives the checkout should not look there.
 */
export function servicePath(env: NodeJS.ProcessEnv = process.env): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...(env.PATH ?? "").split(":"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]) {
    if (!raw || raw.includes("/node_modules/.bin")) continue;
    let real: string;
    try {
      real = realpathSync(raw);
    } catch {
      continue;
    }
    if (seen.has(real)) continue;
    seen.add(real);
    out.push(real);
  }
  return out.join(":");
}

export class LaunchdManager {
  readonly platform = "launchd" as const;
  readonly name: string;
  readonly definitionPath: string;
  private readonly domain: string;
  private readonly exec: Exec;
  constructor(private readonly input: ServiceManagerInput) {
    this.name = launchdLabel(input.instanceId);
    this.definitionPath = join(input.userHome, "Library", "LaunchAgents", `${this.name}.plist`);
    this.domain = `gui/${input.uid ?? process.getuid?.() ?? 501}`;
    this.exec = input.exec ?? realExec;
  }
  render(path = servicePath()): string {
    return renderLaunchdPlist({ instanceId: this.input.instanceId, cli: this.input.cli, home: this.input.flywheelHome, path, logDir: this.input.logDir });
  }
  async install(o: { startNow: boolean; startOnLogin: boolean }): Promise<{ changed: boolean }> {
    mkdirSync(this.input.logDir, { recursive: true, mode: 0o700 });
    const changed = writeIfChanged(this.definitionPath, this.render(servicePath({ PATH: await harnessPath(this.exec) })));
    if (changed) await this.exec("launchctl", ["bootout", `${this.domain}/${this.name}`]);
    await this.exec("launchctl", [o.startOnLogin ? "enable" : "disable", `${this.domain}/${this.name}`]);
    if (o.startNow) {
      const r = await this.exec("launchctl", ["bootstrap", this.domain, this.definitionPath]);
      if (r.code !== 0) await this.exec("launchctl", ["kickstart", "-k", `${this.domain}/${this.name}`]);
    }
    return { changed };
  }
  /** Is there a service definition here — one this instance installed? */
  private isInstalled(): boolean {
    return existsSync(this.definitionPath);
  }
  async uninstall(): Promise<void> {
    const installed = this.isInstalled();
    await this.exec("launchctl", ["bootout", `${this.domain}/${this.name}`]);
    // `launchctl disable` writes an override into launchd's own database and leaves it there: for a label that was
    // never installed that is a permanent entry for a job that does not exist. Nothing is disabled that was not
    // installed here.
    if (installed) await this.exec("launchctl", ["disable", `${this.domain}/${this.name}`]);
    rmSync(this.definitionPath, { force: true });
  }
  async start(): Promise<void> {
    await this.install({ startNow: true, startOnLogin: true });
  }
  /**
   * `bootout` returns when the job has exited. Exit 3, 5 and 113 mean launchd has no such job loaded, so the service
   * is already stopped.
   */
  async stop(): Promise<void> {
    const r = await this.exec("launchctl", ["bootout", `${this.domain}/${this.name}`], { timeoutMs: STOP_TIMEOUT_MS });
    if (r.code !== 0 && ![3, 5, 113].includes(r.code)) throw new Error(`Could not stop ${this.name}: ${lastLine(r)}`);
  }
  async restart(): Promise<void> {
    await this.exec("launchctl", ["kickstart", "-k", `${this.domain}/${this.name}`]);
  }
  async status(): Promise<ServiceStatus> {
    const r = await this.exec("launchctl", ["print", `${this.domain}/${this.name}`]);
    const pid = Number.parseInt(r.stdout.match(/\bpid = (\d+)/)?.[1] ?? "", 10);
    return { platform: "launchd", name: this.name, installed: this.isInstalled(), active: r.code === 0 && /state = running/.test(r.stdout), pid: Number.isInteger(pid) ? pid : null, definitionPath: this.definitionPath };
  }
}

export class SystemdManager {
  readonly platform = "systemd" as const;
  readonly name: string;
  readonly definitionPath: string;
  private readonly exec: Exec;
  constructor(private readonly input: ServiceManagerInput) {
    this.name = systemdUnitName(input.instanceId);
    this.definitionPath = join(input.userHome, ".config", "systemd", "user", this.name);
    this.exec = input.exec ?? realExec;
  }
  render(path = servicePath()): string {
    return renderSystemdUnit({ instanceId: this.input.instanceId, cli: this.input.cli, home: this.input.flywheelHome, path, logDir: this.input.logDir });
  }
  async install(o: { startNow: boolean; startOnLogin: boolean }): Promise<{ changed: boolean }> {
    mkdirSync(this.input.logDir, { recursive: true, mode: 0o700 });
    const changed = writeIfChanged(this.definitionPath, this.render(servicePath({ PATH: await harnessPath(this.exec) })));
    if (changed) await this.exec("systemctl", ["--user", "daemon-reload"]);
    await this.exec("systemctl", ["--user", o.startOnLogin ? "enable" : "disable", this.name]);
    if (o.startNow) await this.exec("systemctl", ["--user", changed ? "restart" : "start", this.name]);
    return { changed };
  }
  async uninstall(): Promise<void> {
    await this.exec("systemctl", ["--user", "disable", "--now", this.name]);
    rmSync(this.definitionPath, { force: true });
    await this.exec("systemctl", ["--user", "daemon-reload"]);
  }
  /** A unit that failed too often in a row refuses every start until its count is reset. */
  async start(): Promise<void> {
    await this.exec("systemctl", ["--user", "reset-failed", this.name]);
    await this.exec("systemctl", ["--user", "start", this.name]);
  }
  /** `systemctl stop` returns when the unit has stopped. */
  async stop(): Promise<void> {
    const r = await this.exec("systemctl", ["--user", "stop", this.name], { timeoutMs: STOP_TIMEOUT_MS });
    if (r.code !== 0) throw new Error(`Could not stop ${this.name}: ${lastLine(r)}`);
  }
  async restart(): Promise<void> {
    await this.exec("systemctl", ["--user", "reset-failed", this.name]);
    await this.exec("systemctl", ["--user", "restart", this.name]);
  }
  /** Offered, never forced: without it a user unit stops when the last session of that user ends. */
  async enableLinger(): Promise<void> {
    await this.exec("loginctl", ["enable-linger"]);
  }
  async status(): Promise<ServiceStatus> {
    const r = await this.exec("systemctl", ["--user", "show", this.name, "--property=LoadState,ActiveState,MainPID"]);
    const get = (k: string) => r.stdout.match(new RegExp(`^${k}=(.*)$`, "m"))?.[1] ?? "";
    const pid = Number.parseInt(get("MainPID"), 10);
    return { platform: "systemd", name: this.name, installed: get("LoadState") === "loaded", active: get("ActiveState") === "active", pid: pid > 0 ? pid : null, definitionPath: this.definitionPath };
  }
}

export type ServiceManager = LaunchdManager | SystemdManager;

/** A started instance gets this long to write its pid file. After that, no pid file means it did not start. */
const START_GRACE_MS = 60_000;

/**
 * Stands in for a service manager on a machine that has none, such as a CI runner. `start` runs the restart command
 * in a shell. The command must start Flywheel in the background and return. `stop` sends SIGTERM to the
 * supervisor that the pid file names, and waits for it to exit.
 */
export class CommandService {
  readonly platform = "command" as const;
  readonly name = "the restart command";
  private readonly exec: Exec;
  private readonly kill: (pid: number, signal: NodeJS.Signals) => void;
  private readonly clock: { now: () => number; sleep: (ms: number) => Promise<void> };
  private startedAt: number | null = null;
  private seen = false;
  constructor(
    private readonly o: {
      command: string;
      /** The pid of the live supervisor, or null. */
      pidOf: () => number | null;
      exec?: Exec | undefined;
      kill?: ((pid: number, signal: NodeJS.Signals) => void) | undefined;
      clock?: { now: () => number; sleep: (ms: number) => Promise<void> } | undefined;
      /** The ports of the instance. `stop` returns only when each one is free, so the next start can listen. */
      ports?: (() => number[]) | undefined;
      isPortFree?: ((port: number) => Promise<boolean>) | undefined;
    },
  ) {
    this.exec = o.exec ?? realExec;
    this.kill = o.kill ?? ((pid, signal) => void process.kill(pid, signal));
    this.clock = o.clock ?? { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };
  }
  async start(): Promise<void> {
    this.startedAt = this.clock.now();
    this.seen = false;
    const r = await this.exec("sh", ["-c", this.o.command], { timeoutMs: 60_000 });
    if (r.code !== 0) throw new Error(`The restart command exited ${r.code}: ${lastLine(r)}`);
  }
  async stop(): Promise<void> {
    const pid = this.o.pidOf();
    if (pid === null) return;
    this.kill(pid, "SIGTERM");
    const deadline = this.clock.now() + STOP_TIMEOUT_MS;
    while (this.o.pidOf() !== null) {
      if (this.clock.now() >= deadline) throw new Error(`Flywheel with pid ${pid} did not stop within ${STOP_TIMEOUT_MS / 1000} seconds.`);
      await this.clock.sleep(250);
    }
    // The supervisor can exit a moment before its children do. A child that still listens makes the next start fail.
    const isPortFree = this.o.isPortFree ?? ((port: number) => isPortFreeOnHost(port));
    for (const port of this.o.ports?.() ?? []) {
      while (!(await isPortFree(port))) {
        if (this.clock.now() >= deadline) throw new Error(`Flywheel stopped, but port ${port} is still taken ${STOP_TIMEOUT_MS / 1000} seconds after the stop.`);
        await this.clock.sleep(250);
      }
    }
  }
  async status(): Promise<ServiceStatus> {
    const pid = this.o.pidOf();
    return { platform: "command", name: this.name, installed: true, active: pid !== null, pid, definitionPath: "" };
  }
  /**
   * Why the instance that `start` started is gone, or null while it runs or can still start. A health check stops
   * waiting when this gives a reason, because no service manager starts the instance again.
   */
  async exited(): Promise<string | null> {
    if (this.o.pidOf() !== null) {
      this.seen = true;
      return null;
    }
    if (this.seen) return "Flywheel stopped after the start";
    if (this.startedAt !== null && this.clock.now() - this.startedAt >= START_GRACE_MS) return `Flywheel did not start within ${START_GRACE_MS / 1000} seconds of the restart command`;
    return null;
  }
}

/** launchd on macOS, a systemd user manager on Linux when one is running, nothing elsewhere (`start` in a terminal). */
export async function detectServiceManager(input: ServiceManagerInput & { platform?: NodeJS.Platform | undefined }): Promise<ServiceManager | null> {
  const platform = input.platform ?? process.platform;
  const exec = input.exec ?? realExec;
  if (platform === "darwin") return new LaunchdManager(input);
  if (platform === "linux" && (await exec("systemctl", ["--user", "show-environment"])).code === 0) return new SystemdManager(input);
  return null;
}
