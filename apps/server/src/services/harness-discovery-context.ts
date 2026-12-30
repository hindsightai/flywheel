import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { RoleEnv, type DetectedHarness } from "@hindsightai/shared";
import { readClaudeAccount } from "../adapters/claude-local/account";
import { buildClaudeEnv } from "../adapters/claude-local/args";
import { buildCodexEnv } from "../adapters/codex-local";
import { childEnvironment } from "../adapters/spawn";
import { ensureHarnessHome, harnessHomePath } from "../runtime/workdir";

interface ProbeContext {
  item: Pick<DetectedHarness, "kind" | "apiKeyEnv">;
  runtimeId: string;
  companyId: string;
  agentId?: string | undefined;
  settings: Record<string, unknown>;
  instanceDir?: string | undefined;
}

function homeInput(ctx: ProbeContext) {
  return { instanceDir: ctx.instanceDir, companyId: ctx.companyId, agentId: ctx.agentId ?? "_discovery", taskId: null };
}

function environment(ctx: ProbeContext, values: Record<string, string>, parent: NodeJS.ProcessEnv) {
  if (ctx.item.kind === "claude_local") return buildClaudeEnv(parent, values, ctx.settings);
  if (ctx.item.kind === "codex_local") return buildCodexEnv(parent, values);
  return childEnvironment(values, parent);
}

function roleVariables(ctx: ProbeContext) {
  const rows = RoleEnv.array().safeParse(ctx.settings.env);
  return rows.success ? rows.data : [];
}

function providerVariable(name: string, ctx: ProbeContext) {
  if (name === ctx.item.apiKeyEnv || /^(HOME|PATH|XDG_.*|HTTP_PROXY|HTTPS_PROXY|NO_PROXY|SSL_CERT_FILE|NODE_EXTRA_CA_CERTS)$/.test(name)) return true;
  if (ctx.item.kind === "codex_local") return /^(OPENAI_|CODEX_|AZURE_OPENAI_)/.test(name);
  if (ctx.item.kind === "claude_local") return /^(ANTHROPIC_|CLAUDE_|AWS_|GOOGLE_|CLOUD_ML_REGION$)/.test(name);
  return false;
}

/** Inode and change-time detect atomic replacement and in-place writes without opening the login file. */
function fileRevision(file: string) {
  try {
    const st = statSync(file, { bigint: true });
    return [file, String(st.ino), String(st.ctimeNs), String(st.size)];
  } catch { return [file, "unavailable"]; }
}

export function credentialScope(ctx: ProbeContext): string {
  const distributed = ctx.runtimeId !== "local";
  const literals = Object.fromEntries(roleVariables(ctx).flatMap(row =>
    providerVariable(row.name, ctx) && row.value !== undefined ? [[row.name, row.value]] : []));
  // Worker process credentials are represented by its published revision. The API and worker
  // can both stat the scoped login file on the shared instance volume.
  const env = environment(ctx, literals, distributed ? {} : process.env);
  let file: string | undefined;
  let account: string | undefined;
  if (ctx.item.kind === "codex_local" || ctx.item.kind === "claude_local") {
    const codex = ctx.item.kind === "codex_local";
    const trusted: NodeJS.ProcessEnv = distributed ? {} : environment(ctx, {}, process.env);
    const home = distributed ? harnessHomePath(homeInput(ctx))
      : (codex ? trusted.CODEX_HOME : trusted.CLAUDE_CONFIG_DIR) ?? join(trusted.HOME ?? homedir(), codex ? ".codex" : ".claude");
    file = join(home, codex ? "auth.json" : ".credentials.json");
    if (!codex) account = readClaudeAccount(join(distributed || trusted.CLAUDE_CONFIG_DIR ? home : trusted.HOME ?? homedir(), ".claude.json"))?.revision;
  }
  const selected = Object.entries(env).filter(([name]) => providerVariable(name, ctx)).sort(([a], [b]) => a.localeCompare(b));
  return createHash("sha256").update(JSON.stringify([selected, file && fileRevision(file), account])).digest("hex");
}

/** Settings probes have no run-scoped connection grants. Ignore tool-only connections. */
export async function modelProbeEnv(ctx: ProbeContext & { bindings: Record<string, string> }): Promise<NodeJS.ProcessEnv> {
  const values = { ...ctx.bindings };
  const args = Array.isArray(ctx.settings.extraArgs) ? ctx.settings.extraArgs.filter((v): v is string => typeof v === "string") : [];
  const codexOverride = ctx.item.kind === "codex_local" && args.some(arg => {
    if (/^(?:--oss|--local-provider|--profile|--config-profile|--remote|--remote-auth-token-env|--cloud|--env)(?:=|$)|^-p/.test(arg)) return true;
    const key = arg.replace(/^(?:-c=?|--config=)/, "").split("=")[0]!.trim().replace(/["']/g, "");
    return /^(?:model_providers?|profiles?|cli_auth_credentials_store|forced_login_method|forced_chatgpt_workspace_id|openai_base_url|chatgpt_base_url)(?:\.|$)/.test(key);
  });
  const claudeOverride = ctx.item.kind === "claude_local" && args.some(arg => /^(?:--betas|--environment|--remote)(?:=|$)/.test(arg));
  if (codexOverride || claudeOverride) throw new Error("Model discovery does not support this provider override");
  for (const row of roleVariables(ctx)) {
    if (!providerVariable(row.name, ctx)) continue;
    if (row.fromConnection) throw new Error("Provider configuration requires a run-scoped connection");
    // A settings read cannot select another account's credential directory or redirect its
    // metadata request through an agent-provided proxy, CA file, or executable search path.
    const supported = row.name === ctx.item.apiKeyEnv || [
      "OPENAI_API_KEY", "CODEX_API_KEY", "OPENAI_ORG_ID", "OPENAI_PROJECT_ID", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN",
    ].includes(row.name);
    if (!supported) {
      throw new Error("Model discovery requires the runtime's own account and network settings");
    }
    if (row.value !== undefined) values[row.name] = row.value;
  }
  const distributed = ctx.runtimeId !== "local";
  if (distributed && (ctx.item.kind === "codex_local" || ctx.item.kind === "claude_local")) {
    const name = ctx.item.kind === "codex_local" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR";
    values[name] = ensureHarnessHome(homeInput(ctx));
  }
  const env = environment(ctx, values, process.env);
  for (const key of Object.keys(env)) {
    if (/(?:_API_KEY|_AUTH_TOKEN|_OAUTH_TOKEN)$/.test(key) && !providerVariable(key, ctx)) delete env[key];
  }
  return env;
}
