import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexSandboxProbeArgs } from "../../../apps/server/src/adapters/codex-local/args";
import type { Exec, ExecResult } from "./exec";

const shipped = "/usr/share/apparmor/extra-profiles/bwrap-userns-restrict";
const active = "/etc/apparmor.d/bwrap-userns-restrict";
const disabled = "/etc/apparmor.d/disable/bwrap-userns-restrict";

export async function probeCodexSandbox(exec: Exec, binary = "codex"): Promise<ExecResult> {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "hos-codex-probe-")));
  try {
    const result = await exec(binary, codexSandboxProbeArgs("workspace-write", true), {
      cwd, timeoutMs: 15_000, env: { PATH: process.env.PATH, HOME: process.env.HOME, CODEX_HOME: cwd },
    });
    if (result.code === 0 && result.stdout.trimEnd() !== cwd) return { code: 1, stdout: "", stderr: "Codex did not report the probe working directory" };
    return result;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function matchesUbuntuHost(): boolean {
  try {
    const os = readFileSync("/etc/os-release", "utf8");
    return /^ID="?ubuntu"?$/m.test(os) && /^VERSION_ID="?24\.04"?$/m.test(os)
      && readFileSync("/proc/sys/kernel/apparmor_restrict_unprivileged_userns", "utf8").trim() === "1"
      && readFileSync("/proc/sys/kernel/unprivileged_userns_clone", "utf8").trim() === "1";
  } catch {
    return false;
  }
}

function systemHelperIsProtected(): boolean {
  try {
    return ["/", "/usr", "/usr/bin", "/usr/bin/bwrap"].every((path) => {
      const stat = lstatSync(path);
      return stat.uid === 0 && (stat.mode & 0o022) === 0
        && (path === "/usr/bin/bwrap" ? stat.isFile() && (stat.mode & 0o6000) === 0 : stat.isDirectory());
    });
  } catch {
    return false;
  }
}

export function sandboxFailure(result: ExecResult): string {
  const line = result.stderr.trim().split("\n").at(-1);
  return result.code === 124 ? "Codex sandbox startup timed out" : `Codex sandbox startup failed (${line?.slice(0, 240) || `exit ${result.code}`})`;
}

/** Root commands use only distribution-owned binaries, packages and profile paths. */
export async function ensureCodexSandbox(exec: Exec, say: (line: string) => void, options: {
  platform?: NodeJS.Platform;
  ubuntuHost?: () => boolean;
  root?: boolean;
  protectedHelper?: () => boolean;
} = {}): Promise<void> {
  if ((options.platform ?? process.platform) !== "linux") return;
  const initial = await probeCodexSandbox(exec);
  if (initial.code === 0 || initial.code === 127) return;
  say(sandboxFailure(initial));
  if (!/bwrap: setting up uid map: Permission denied/.test(initial.stderr) || !(options.ubuntuHost ?? matchesUbuntuHost)()) {
    say("Check the Codex sandbox prerequisites for this host, then run hindsight-os doctor harnesses.");
    return;
  }

  // Keep a local override or an administrator's explicit disable in effect.
  if ((await exec("/usr/bin/test", ["-e", disabled])).code === 0 || (await exec("/usr/bin/test", ["-L", disabled])).code === 0) {
    say(`The Ubuntu bubblewrap profile is disabled in ${disabled}. Ask the host administrator to review it.`);
    return;
  }
  const root = options.root ?? (process.getuid?.() === 0);
  const admin = (file: string, args: string[]) => root
    ? exec(file, args, { timeoutMs: 180_000 })
    : exec("/usr/bin/sudo", ["-n", "--", file, ...args], { timeoutMs: 180_000 });
  say("Installing Ubuntu's bubblewrap sandbox and its AppArmor profile.");
  const installed = await admin("/usr/bin/apt-get", ["install", "-y", "--no-install-recommends", "bubblewrap", "apparmor-profiles"]);
  if (installed.code !== 0) {
    say("Run sudo apt-get install --no-install-recommends bubblewrap apparmor-profiles.");
    say(`If ${active} is absent, run sudo ln -sT ${shipped} ${active}. Load the distribution profile with sudo apparmor_parser -r ${active}, then run hindsight-os doctor harnesses.`);
    return;
  }
  if (!(options.protectedHelper ?? systemHelperIsProtected)()) {
    say("Ask the administrator to verify the ownership and permissions of /usr/bin/bwrap and its parent directories.");
    return;
  }
  // ln -T creates the link only if the target path is available, including under concurrent installs.
  await admin("/usr/bin/ln", ["-sT", shipped, active]);
  if ((await exec("/usr/bin/cmp", ["-s", shipped, active])).code !== 0) {
    say(`Ask the host administrator to review ${active} against ${shipped}.`);
    return;
  }
  if ((await admin("/usr/sbin/apparmor_parser", ["-r", shipped])).code !== 0) {
    say(`Load the Ubuntu profile with sudo apparmor_parser -r ${active}, then run hindsight-os doctor harnesses.`);
    return;
  }
  const checked = await probeCodexSandbox(exec);
  say(checked.code === 0 ? "Codex ran a shell command in its workspace sandbox." : sandboxFailure(checked));
}
