import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { Browser, ChromeReleaseChannel, computeExecutablePath, detectBrowserPlatform, install, resolveBuildId } from "@puppeteer/browsers";
import type { Command } from "commander";
import pc from "picocolors";
import { findChromium } from "../../../apps/server/src/services/chromium";
import { readConfig, readEnvFile } from "./config";
import { realExec, type Exec } from "./exec";
import { removeEnvValue, writeEnvValue } from "./harness-setup";
import { currentPaths, type InstancePaths } from "./home";

/**
 * The browser that agents use, on this machine. The server looks for one with `findChromium`, at its start. This
 * module asks the same function, with the same environment and the same data dir, so the CLI and the server agree.
 *
 * When the server would find none, `ensureBrowser` downloads Chrome for Testing into `<instance>/browsers`, which is
 * where `findChromium` looks first after HOS_CHROMIUM_PATH. On Linux it then installs the shared libraries that
 * Chrome needs, and it starts Chrome once to prove that it runs. No step throws: a browser that is missing stops
 * nothing else, and each failure prints the command that fixes it.
 */

export const INSTALL_COMMAND = "hindsight-os browser install";

/** The browsers this instance downloaded. The server's data dir is the instance root (HOS_INSTANCE_DIR). */
export function browsersDir(paths: InstancePaths): string {
  return join(paths.root, "browsers");
}

/** What the server reads: the process environment over the instance `.env`. See `childEnv`. */
export function serverEnv(paths: InstancePaths, processEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = { ...readEnvFile(paths.envFile) };
  for (const [k, v] of Object.entries(processEnv)) if (v !== undefined) merged[k] = v;
  return merged;
}

export type FoundBrowser = { kind: "relay"; url: string } | { kind: "chromium"; path: string; downloaded: boolean };

/** The browser the server would use: the relay when one is set, else the Chromium that `findChromium` finds. */
export function findBrowser(
  paths: InstancePaths,
  env: NodeJS.ProcessEnv,
  find: (env: NodeJS.ProcessEnv, dataDir: string) => string | null = findChromium,
): FoundBrowser | null {
  const relay = env.HOS_BROWSER_RELAY_URL?.trim();
  if (relay) return { kind: "relay", url: relay };
  const path = find(env, paths.root);
  if (!path) return null;
  const inside = relative(browsersDir(paths), path);
  return { kind: "chromium", path, downloaded: inside !== "" && !inside.startsWith("..") && !inside.startsWith(sep) };
}

/** Downloads Chrome for Testing, stable channel, into `cacheDir`, and answers the path of its executable. */
export type DownloadChrome = (cacheDir: string) => Promise<string>;

export const downloadChrome: DownloadChrome = async (cacheDir) => {
  const platform = detectBrowserPlatform();
  // Google publishes no Chrome for Testing for Linux on arm64. `detectBrowserPlatform` still answers "linux" there.
  if (!platform || (process.platform === "linux" && process.arch !== "x64")) throw new Error(`Chrome for Testing has no build for ${process.platform} on ${process.arch}`);
  const buildId = await resolveBuildId(Browser.CHROME, platform, ChromeReleaseChannel.STABLE);
  // A download that stopped leaves its folder with no executable, and the library then refuses every later try.
  const executable = computeExecutablePath({ browser: Browser.CHROME, buildId, cacheDir, platform });
  const folder = join(cacheDir, "chrome", `${platform}-${buildId}`);
  if (existsSync(folder) && !existsSync(executable)) rmSync(folder, { recursive: true, force: true });
  return (await install({ browser: Browser.CHROME, buildId, cacheDir, platform })).executablePath;
};

/**
 * The system's own Chromium package, installed with its package manager. It is the way on a machine where Chrome for
 * Testing does not download, such as Linux on arm64. Debian names the package `chromium`. Ubuntu has it only as a
 * snap. Fedora names it `chromium`. Answers true when a command succeeded.
 */
async function installSystemChromium(o: { exec: Exec; say: (line: string) => void; root: boolean; interactive: boolean }): Promise<boolean> {
  const { exec, say } = o;
  const options: { file: string; args: string[] }[][] = [];
  if ((await exec("apt-get", ["--version"])).code === 0) {
    const install = { file: "env", args: ["DEBIAN_FRONTEND=noninteractive", "apt-get", "install", "-y", "--no-install-recommends", "chromium"] };
    options.push([install], [{ file: "apt-get", args: ["update"] }, install]);
  }
  for (const kind of ["dnf", "yum"]) if ((await exec(kind, ["--version"])).code === 0) options.push([{ file: kind, args: ["install", "-y", "chromium"] }]);
  if ((await exec("snap", ["version"])).code === 0) options.push([{ file: "snap", args: ["install", "chromium"] }]);
  if (options.length === 0) {
    say(`This machine has no apt-get, dnf, yum or snap, so Hindsight OS cannot install Chromium. Install Google Chrome or Chromium yourself, then run ${pc.cyan(INSTALL_COMMAND)}.`);
    return false;
  }
  const prefix = await rootPrefix({ ...o, what: "Chromium" });
  if (!prefix) {
    const sudo = o.root ? "" : "sudo ";
    const fix = options.map((steps) => steps.map((step) => `${sudo}${step.file} ${step.args.map(quote).join(" ")}`).join(" && ")).at(-1)!;
    say(`Installing Chromium needs root, and sudo asks for a password that only a person can type. Run this command, then ${pc.cyan(INSTALL_COMMAND)}: ${pc.cyan(fix)}`);
    return false;
  }
  say("Installing the system's Chromium package.");
  let failure = "";
  for (const steps of options) {
    failure = "";
    for (const step of steps) {
      const r = await exec(prefix.length > 0 ? prefix[0]! : step.file, prefix.length > 0 ? [...prefix.slice(1), step.file, ...step.args] : step.args, { timeoutMs: INSTALL_TIMEOUT_MS });
      if (r.code !== 0) {
        failure = `${step.file === "env" ? "apt-get" : step.file} install failed: ${lastLine(r)}`;
        break;
      }
    }
    if (!failure) return true;
  }
  say(pc.yellow(`${failure}. Install Google Chrome or Chromium yourself, then run ${pc.cyan(INSTALL_COMMAND)}.`));
  return false;
}

/** The libraries that `ldd` cannot resolve for `binary`. Empty when all resolve, or when there is no `ldd`. */
export async function missingLibraries(exec: Exec, binary: string): Promise<string[]> {
  const r = await exec("ldd", [binary], { timeoutMs: 30_000 });
  if (r.code === 127) return [];
  const missing = r.stdout
    .split("\n")
    .filter((line) => line.includes("not found"))
    .map((line) => line.trim().split(/\s+/)[0]!)
    .filter(Boolean);
  return [...new Set(missing)];
}

/**
 * The Debian packages that Chrome for Testing needs. Chrome ships them in `deb.deps` next to its binary, one
 * dependency on each line. This list is used only when that file is missing.
 */
const DEBIAN_PACKAGES = [
  "ca-certificates",
  "fonts-liberation",
  "libasound2",
  "libatk-bridge2.0-0",
  "libatk1.0-0",
  "libatspi2.0-0",
  "libcairo2",
  "libcups2",
  "libdbus-1-3",
  "libexpat1",
  "libgbm1",
  "libglib2.0-0",
  "libgtk-3-0",
  "libnspr4",
  "libnss3",
  "libpango-1.0-0",
  "libudev1",
  "libvulkan1",
  "libx11-6",
  "libxcb1",
  "libxcomposite1",
  "libxdamage1",
  "libxext6",
  "libxfixes3",
  "libxkbcommon0",
  "libxrandr2",
  "xdg-utils",
];

/** The Fedora, RHEL and Amazon Linux packages for the same libraries. */
export const FEDORA_PACKAGES = ["nss", "atk", "at-spi2-atk", "cups-libs", "libdrm", "libxkbcommon", "libXcomposite", "libXdamage", "libXrandr", "mesa-libgbm", "pango", "alsa-lib"];

/** The dependencies in the `deb.deps` file next to `binary`, joined for `apt-get satisfy`. */
export function debianDependencies(binary: string): string {
  const file = join(dirname(binary), "deb.deps");
  const lines = existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
    : [];
  return (lines.length > 0 ? lines : DEBIAN_PACKAGES).join(", ");
}

type PackageManager = { kind: "apt"; dependencies: string } | { kind: "dnf" | "yum"; packages: string[] };

async function detectPackageManager(exec: Exec, binary: string): Promise<PackageManager | null> {
  if ((await exec("apt-get", ["--version"])).code === 0) return { kind: "apt", dependencies: debianDependencies(binary) };
  for (const kind of ["dnf", "yum"] as const) if ((await exec(kind, ["--version"])).code === 0) return { kind, packages: FEDORA_PACKAGES };
  return null;
}

/** The commands that install the packages, in order. Each is run until one in a step succeeds. */
function installSteps(manager: PackageManager): { file: string; args: string[] }[][] {
  if (manager.kind === "apt") {
    const satisfy = { file: "apt-get", args: ["satisfy", "-y", "--no-install-recommends", manager.dependencies] };
    // A fresh VM often has no package lists. `satisfy` then fails, and it works after `apt-get update`.
    return [[satisfy], [{ file: "apt-get", args: ["update"] }, satisfy]];
  }
  return [[{ file: manager.kind, args: ["install", "-y", ...manager.packages] }]];
}

const quote = (arg: string) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `"${arg.replace(/(["\\$`])/g, "\\$1")}"`);

/** The one command a person runs to install the packages. */
export function manualCommand(manager: PackageManager | null, root: boolean): string {
  const sudo = root ? "" : "sudo ";
  if (!manager) return `${sudo}apt-get update && ${sudo}apt-get satisfy -y --no-install-recommends ${quote(DEBIAN_PACKAGES.join(", "))}`;
  if (manager.kind === "apt") return `${sudo}apt-get update && ${sudo}apt-get satisfy -y --no-install-recommends ${quote(manager.dependencies)}`;
  return `${sudo}${manager.kind} install -y ${manager.packages.join(" ")}`;
}

export interface EnsureBrowserDeps {
  exec?: Exec | undefined;
  say?: ((line: string) => void) | undefined;
  /** The process environment. The instance `.env` is read under it. */
  env?: NodeJS.ProcessEnv | undefined;
  platform?: NodeJS.Platform | undefined;
  /** Whether this process runs as root. */
  root?: boolean | undefined;
  /** Whether a person is at this terminal, who can type the sudo password. */
  interactive?: boolean | undefined;
  find?: ((env: NodeJS.ProcessEnv, dataDir: string) => string | null) | undefined;
  download?: DownloadChrome | undefined;
}

export interface EnsureBrowserResult {
  /**
   * `found`: the server already had a browser, and nothing changed. `installed`: Chrome runs now, or the way the server
   * starts it changed. `incomplete`: Chrome is there but does not run yet. `failed`: no browser.
   */
  outcome: "found" | "installed" | "incomplete" | "failed";
  path?: string | undefined;
}

const lastLine = (r: { stdout: string; stderr: string }) => (r.stderr.trim() || r.stdout.trim()).split("\n").pop() || "no output";
const INSTALL_TIMEOUT_MS = 15 * 60_000;

/**
 * How to run a command as root: directly as root, with `sudo -n` when sudo needs no password, and with plain `sudo`
 * when a person can type one. Null when none of these works.
 */
async function rootPrefix(o: { exec: Exec; say: (line: string) => void; root: boolean; interactive: boolean; what: string }): Promise<string[] | null> {
  if (o.root) return [];
  if ((await o.exec("sudo", ["-n", "true"])).code === 0) return ["sudo", "-n"];
  if (!o.interactive) return null;
  o.say(`sudo asks for your password to install ${o.what}.`);
  return ["sudo"];
}

/**
 * Installs the libraries that `binary` cannot find, with the system's package manager. As root it runs the manager
 * itself. Else it uses `sudo -n` when sudo needs no password, and plain `sudo` when a person can type one. Answers
 * true when no library is missing afterwards.
 */
async function installLibraries(binary: string, missing: string[], o: { exec: Exec; say: (line: string) => void; root: boolean; interactive: boolean }): Promise<boolean> {
  const { exec, say } = o;
  say(`Chrome needs ${missing.length} shared ${missing.length === 1 ? "library" : "libraries"} that this machine does not have: ${missing.join(", ")}.`);
  const manager = await detectPackageManager(exec, binary);
  const fix = manualCommand(manager, o.root);
  if (!manager) {
    say(`This machine has no apt-get, dnf or yum, so Hindsight OS cannot install them. Install them yourself. On Debian or Ubuntu, run: ${pc.cyan(fix)}`);
    return false;
  }
  const prefix = await rootPrefix({ ...o, what: "them" });
  if (!prefix) {
    say(`Installing them needs root, and sudo asks for a password that only a person can type. Run this command, then ${pc.cyan(INSTALL_COMMAND)}: ${pc.cyan(fix)}`);
    return false;
  }
  say(`Installing them with ${manager.kind === "apt" ? "apt-get" : manager.kind}.`);
  const run = (step: { file: string; args: string[] }) => {
    // apt asks no questions with DEBIAN_FRONTEND=noninteractive. `env` carries it through sudo.
    const argv = [...prefix!, ...(manager.kind === "apt" ? ["env", "DEBIAN_FRONTEND=noninteractive"] : []), step.file, ...step.args];
    return exec(argv[0]!, argv.slice(1), { timeoutMs: INSTALL_TIMEOUT_MS });
  };
  let failure = "";
  for (const steps of installSteps(manager)) {
    let ok = true;
    for (const step of steps) {
      const r = await run(step);
      if (r.code !== 0) {
        ok = false;
        failure = `${step.file} ${step.args[0]} failed: ${lastLine(r)}`;
        break;
      }
    }
    if (ok) {
      failure = "";
      break;
    }
  }
  const still = failure ? missing : await missingLibraries(exec, binary);
  if (still.length === 0) {
    say("The shared libraries are installed.");
    return true;
  }
  say(`${failure || `These libraries are still missing: ${still.join(", ")}`}. Run this command, then ${pc.cyan(INSTALL_COMMAND)}: ${pc.cyan(fix)}`);
  return false;
}

const START_ARGS = ["--headless=new", "--disable-gpu", "--dump-dom", "about:blank"];

/** Starts `binary` once, headless, with Chrome's sandbox as the server does. Or without it, when `noSandbox` is set. */
async function startsOnce(exec: Exec, binary: string, noSandbox = false): Promise<{ ok: boolean; detail: string }> {
  const r = await exec(binary, [...(noSandbox ? ["--no-sandbox"] : []), ...START_ARGS], { timeoutMs: 60_000 });
  return { ok: r.code === 0, detail: r.code === 0 ? "" : lastLine(r) };
}

/** The variable that makes the server start the local Chromium with `--no-sandbox`. */
export const NO_SANDBOX_ENV = "HOS_CHROMIUM_NO_SANDBOX";
export const APPARMOR_PROFILE = "/etc/apparmor.d/hindsight-os-chrome";

/**
 * The AppArmor profile that lets `binary` make user namespaces, which Chrome's sandbox needs. Ubuntu 23.10 and later
 * refuse them to every program without such a profile. It confines nothing else.
 */
export function appArmorProfile(binary: string): string {
  return [
    "abi <abi/4.0>,",
    "include <tunables/global>",
    "",
    `profile hindsight-os-chrome "${binary}" flags=(unconfined) {`,
    "  userns,",
    "",
    "  include if exists <local/hindsight-os-chrome>",
    "}",
    "",
  ].join("\n");
}

/** Whether AppArmor refuses user namespaces to programs with no profile. */
async function userNamespacesRestricted(exec: Exec): Promise<boolean> {
  const r = await exec("sysctl", ["-n", "kernel.apparmor_restrict_unprivileged_userns"]);
  return r.code === 0 && r.stdout.trim() === "1";
}

/**
 * Writes the profile into the instance, copies it to /etc/apparmor.d and loads it. Answers true when it is loaded.
 * When there is no root, it prints the commands.
 */
async function installAppArmorProfile(paths: InstancePaths, binary: string, o: { exec: Exec; say: (line: string) => void; root: boolean; interactive: boolean }): Promise<boolean> {
  const { exec, say } = o;
  const local = join(browsersDir(paths), "hindsight-os-chrome.apparmor");
  mkdirSync(dirname(local), { recursive: true });
  writeFileSync(local, appArmorProfile(binary));
  const steps = [
    { file: "install", args: ["-m", "644", local, APPARMOR_PROFILE] },
    { file: "apparmor_parser", args: ["-r", APPARMOR_PROFILE] },
  ];
  const commands = steps.map((step) => `sudo ${[step.file, ...step.args].map(quote).join(" ")}`).join(" && ");
  const prefix = await rootPrefix({ ...o, what: "the AppArmor profile" });
  if (!prefix) {
    say(`Installing the profile needs root, and sudo asks for a password that only a person can type. To keep Chrome's sandbox, run these commands, then ${pc.cyan(INSTALL_COMMAND)}: ${pc.cyan(commands)}`);
    return false;
  }
  say(`Installing the AppArmor profile ${APPARMOR_PROFILE}.`);
  for (const step of steps) {
    const argv = [...prefix, step.file, ...step.args];
    const r = await exec(argv[0]!, argv.slice(1), { timeoutMs: 120_000 });
    if (r.code !== 0) {
      say(pc.yellow(`${step.file} failed: ${lastLine(r)}. To keep Chrome's sandbox, run these commands, then ${pc.cyan(INSTALL_COMMAND)}: ${commands}`));
      return false;
    }
  }
  say("The AppArmor profile is loaded.");
  return true;
}

/**
 * Decides whether the server starts Chrome with its sandbox, and records the answer in the instance `.env`.
 *
 * The sandbox works: HOS_CHROMIUM_NO_SANDBOX goes away. Only `--no-sandbox` works and AppArmor is the cause: the
 * profile is installed and the sandbox is tried again. Root, or a sandbox that still fails: HOS_CHROMIUM_NO_SANDBOX=1,
 * so agents have a browser, and the person reads why.
 */
async function settleSandbox(
  paths: InstancePaths,
  binary: string,
  o: { exec: Exec; say: (line: string) => void; root: boolean; interactive: boolean; platform: NodeJS.Platform; downloaded: boolean; quiet: boolean },
): Promise<EnsureBrowserResult> {
  const { exec, say } = o;
  const sandboxed = (): EnsureBrowserResult => {
    const removed = removeEnvValue(paths.envFile, NO_SANDBOX_ENV);
    if (removed) say(`Chrome's sandbox works now, so ${NO_SANDBOX_ENV} is gone from ${paths.envFile}.`);
    // A browser that was found and works as before needs no more lines.
    if (o.quiet && !removed) return { outcome: "found", path: binary };
    say("Chrome starts with its sandbox. Agents use it from the next start of Hindsight OS.");
    return { outcome: "installed", path: binary };
  };
  const first = await startsOnce(exec, binary);
  if (first.ok) return sandboxed();
  if (!(await startsOnce(exec, binary, true)).ok) {
    say(pc.yellow(`Chrome is at ${binary}, but it did not start: ${first.detail}.`));
    say(`When that is fixed, run ${pc.cyan("hindsight-os doctor")} to check the browser again.`);
    return { outcome: "incomplete", path: binary };
  }
  let reason: string;
  if (o.root) {
    reason = "Hindsight OS runs as root, and Chrome refuses its sandbox for root. To keep the sandbox, run Hindsight OS as a user that is not root";
  } else if (o.platform === "linux" && o.downloaded && (await userNamespacesRestricted(exec))) {
    say("Chrome starts only with --no-sandbox, because AppArmor on this machine stops programs from making user namespaces. Chrome's sandbox needs them.");
    if ((await installAppArmorProfile(paths, binary, o)) && (await startsOnce(exec, binary)).ok) return sandboxed();
    reason = "AppArmor on this machine stops Chrome's sandbox";
  } else {
    reason = `Chrome cannot start its sandbox on this machine: ${first.detail}`;
  }
  // The server already starts Chrome so. A second run says it once, and asks for no restart.
  if (readEnvFile(paths.envFile)[NO_SANDBOX_ENV] === "1") {
    say(`Agents' browser runs without Chrome's sandbox on this machine (${NO_SANDBOX_ENV}=1). ${reason}.`);
    return { outcome: "found", path: binary };
  }
  writeEnvValue(paths.envFile, NO_SANDBOX_ENV, "1");
  say(pc.yellow(`Agents' browser runs without Chrome's sandbox on this machine. ${reason}.`));
  say(`${paths.envFile} now holds ${NO_SANDBOX_ENV}=1, so the server starts Chrome with --no-sandbox. Agents use it from the next start of Hindsight OS.`);
  return { outcome: "installed", path: binary };
}

/**
 * Makes sure the server finds a browser. Used by `onboard`, by `update`, and by `hindsight-os browser install`.
 * It never throws.
 */
export async function ensureBrowser(paths: InstancePaths, deps: EnsureBrowserDeps = {}): Promise<EnsureBrowserResult> {
  const exec = deps.exec ?? realExec;
  const say = deps.say ?? ((line: string) => console.log(line));
  const platform = deps.platform ?? process.platform;
  const root = deps.root ?? process.getuid?.() === 0;
  const interactive = deps.interactive ?? false;
  try {
    const env = serverEnv(paths, deps.env ?? process.env);
    const found = findBrowser(paths, env, deps.find ?? findChromium);
    if (found?.kind === "relay") {
      say(`Agents use the browser relay at ${found.url}. Nothing to install.`);
      return { outcome: "found" };
    }
    if (env.HOS_CHROMIUM_PATH && found?.path !== env.HOS_CHROMIUM_PATH) {
      say(pc.yellow(`HOS_CHROMIUM_PATH names ${env.HOS_CHROMIUM_PATH}, but no program runs there.`));
    }
    let binary: string;
    if (found && !found.downloaded) {
      say(`Agents use the browser at ${found.path}. Nothing to install.`);
      // On Linux the sandbox can fail for root or under AppArmor. The server must know before it starts Chrome.
      if (platform !== "linux") return { outcome: "found", path: found.path };
      return await settleSandbox(paths, found.path, { exec, say, root, interactive, platform, downloaded: false, quiet: true });
    }
    if (found) {
      binary = found.path;
      say(`Chrome for Testing is already at ${binary}.`);
    } else {
      const dir = browsersDir(paths);
      say(`No browser found. Downloading Chrome for Testing into ${dir}. This takes a minute or two.`);
      try {
        binary = await (deps.download ?? downloadChrome)(dir);
      } catch (err) {
        say(pc.yellow(`Could not download Chrome for Testing: ${err instanceof Error ? err.message : String(err)}.`));
        // On Linux the system's own Chromium package is the second way.
        const system = platform === "linux" && (await installSystemChromium({ exec, say, root, interactive })) ? findBrowser(paths, env, deps.find ?? findChromium) : null;
        if (system?.kind === "chromium") {
          say(`Agents use the browser at ${system.path}.`);
          return await settleSandbox(paths, system.path, { exec, say, root, interactive, platform, downloaded: false, quiet: false });
        }
        say(`Agents have no browser until you run ${pc.cyan(INSTALL_COMMAND)}.`);
        return { outcome: "failed" };
      }
      say(`Downloaded Chrome for Testing to ${binary}.`);
    }
    if (platform === "linux") {
      const missing = await missingLibraries(exec, binary);
      if (missing.length > 0 && !(await installLibraries(binary, missing, { exec, say, root, interactive }))) return { outcome: "incomplete", path: binary };
    }
    return await settleSandbox(paths, binary, { exec, say, root, interactive, platform, downloaded: true, quiet: false });
  } catch (err) {
    say(pc.yellow(`Could not set up a browser: ${err instanceof Error ? err.message : String(err)}. Run ${pc.cyan(INSTALL_COMMAND)} later.`));
    return { outcome: "failed" };
  }
}

/** `hindsight-os browser install`. It exits 1 when agents still have no browser that runs. */
export function registerBrowserInstallCommand(browser: Command, program: Command): void {
  browser
    .command("install")
    .description("Find the browser agents use, or download Chrome for Testing and the libraries it needs")
    .action(async () => {
      const paths = currentPaths(program.opts<{ instance?: string }>().instance);
      if (!readConfig(paths)) throw new Error(`There is no ${paths.config}. Run \`hindsight-os onboard\` first.`);
      const result = await ensureBrowser(paths, { interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY) });
      if (result.outcome === "installed") console.log(`Run ${pc.cyan("hindsight-os service restart")} so a running server finds it.`);
      if (result.outcome === "failed" || result.outcome === "incomplete") process.exitCode = 1;
    });
}
