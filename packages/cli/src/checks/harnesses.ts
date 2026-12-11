import type { DetectedHarness } from "@hindsight-os/shared";
import { probeCodexSandbox, sandboxFailure } from "../codex-sandbox";
import { SIGN_IN } from "./shared";
import type { Check, CheckResult } from "./types";

/** `2.1.269 (Claude Code)` and `codex-cli 0.145.0` both become `2.1.269` / `0.145.0`. */
export function shortVersion(version: string | null): string | null {
  if (!version) return null;
  return version.match(/\d+\.\d+(?:\.\d+)?(?:[-.][\w.]+)?/)?.[0] ?? version.trim();
}

function line(h: DetectedHarness): CheckResult | null {
  const version = shortVersion(h.version);
  const where = [version ? `v${version}` : null, h.path].filter(Boolean).join(" · ");
  // A coding agent nothing can run on yet: say it is here, and say nothing else. Advice to sign in would change
  // nothing until the adapter for it exists, and a step that changes nothing is worse than no step.
  if (!h.adapter) {
    if (h.status === "missing") return null;
    return { name: h.label, status: "pass", message: `Installed (${where || "no version reported"}); agents cannot be run on it yet` };
  }
  if (h.status === "ready") {
    return { name: h.label, status: "pass", message: [h.account ? `Signed in as ${h.account}` : "Signed in", where].filter(Boolean).join(" · ") };
  }
  if (h.status === "needs_login") {
    return { name: h.label, status: "warn", message: `Installed (${where || "no version reported"}), not signed in`, fix: SIGN_IN[h.kind] ?? `Sign in to ${h.label}` };
  }
  if (h.status === "unknown") {
    // Detection says what it found and names no next step, because it does not know who is reading. This reader is an
    // operator at a terminal, so the step is: run the thing and watch it.
    return { name: h.label, status: "warn", message: h.detail ?? "Installed, but the sign-in check did not answer", fix: h.binary ? `Run \`${h.binary}\` in a terminal and see what it is waiting for` : `Open ${h.label} and see what it is waiting for` };
  }
  return { name: h.label, status: "warn", message: "Not installed", fix: h.install ? `Install it: ${h.install}` : `Install ${h.label}` };
}

/**
 * One line per coding agent on this computer, plus — only when not one of them can run an agent — the single line
 * that says so. Two yellow lines and no red one would let `doctor` exit 0 on a machine where nothing can work.
 */
export const harnessesCheck: Check = async (ctx, state) => {
  const list = await state.harnesses();
  // Harnesses with no binary (a command, a webhook, the test one) are not things on this machine to report on.
  const machine = list.items.filter((h) => h.binary !== null);
  const results = machine.map(line).filter((r): r is CheckResult => r !== null);
  const codex = machine.find((h) => h.kind === "codex_local" && h.path && h.status !== "missing");
  if (codex?.path && (ctx.platform ?? process.platform) === "linux") {
    const sandbox = await probeCodexSandbox(ctx.exec, codex.path);
    results.push(sandbox.code === 0
      ? { name: "Codex sandbox", status: "pass", message: "Ran a command in the workspace sandbox" }
      : { name: "Codex sandbox", status: "fail", message: sandboxFailure(sandbox), fix: "Run hindsight-os onboard to check sandbox prerequisites for this host." });
  }
  const runnable = machine.filter((h) => h.adapter);
  if (runnable.some((h) => h.status === "ready" || h.status === "unknown")) return results;
  const installed = runnable.find((h) => h.status === "needs_login");
  const toInstall = runnable.find((h) => h.kind === "claude_local") ?? runnable[0];
  const fix = installed ? (SIGN_IN[installed.kind] ?? `Sign in to ${installed.label}`) : toInstall?.install ? `Install one: ${toInstall.install}` : "Install Claude Code: npm install -g @anthropic-ai/claude-code";
  return [...results, { name: "Coding agent", status: "fail", message: "No coding agent on this computer can run your agents", fix }];
};
