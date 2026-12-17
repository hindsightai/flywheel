import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexSandboxProbeArgs } from "./args";
import { resolveOnPath } from "../process";
import { execHarness } from "../spawn";

/** `execHarness` starts a `.cmd` shim on Windows, which `execFile` will not. */
const exec = execHarness;

/** Exercise the worker's sandbox without a model turn, login, or access to provider credentials. */
export async function probeCodexShellHealth(config: Record<string, unknown>, defaultCwd: string): Promise<boolean> {
  const command = resolveOnPath(typeof config.command === "string" ? config.command : "codex");
  if (!command) return false;
  const cwd = typeof config.cwd === "string" && config.cwd ? config.cwd : defaultCwd;
  const sandbox = config.sandbox === "read-only" ? "read-only" : "workspace-write";
  const args = codexSandboxProbeArgs(sandbox, config.networkAccess !== false);
  const probeHome = await mkdtemp(join(tmpdir(), "flywheel-shell-probe-"));
  try {
    const { stdout } = await exec(command, args, {
      cwd, timeout: 5000, killSignal: "SIGKILL", maxBuffer: 16384,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, CODEX_HOME: probeHome },
    });
    return stdout.trimEnd() === await realpath(cwd);
  } catch {
    return false;
  } finally {
    await rm(probeHome, { recursive: true, force: true });
  }
}
