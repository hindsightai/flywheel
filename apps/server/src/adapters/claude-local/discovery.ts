import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import semver from "semver";
import type { HarnessModel } from "@hindsightai/shared";
import { advertisedModel, exchangeModelMetadata } from "../model-metadata";
import { readClaudeAccount } from "./account";
import { execHarness } from "../spawn";

type SignIn = { loggedIn?: boolean; apiProvider?: string; authMethod?: string; apiKeySource?: string; email?: string; orgId?: string; orgName?: string };
type ControlAccount = { apiProvider?: string; apiKeySource?: string; email?: string; organization?: string; subscriptionType?: string };

export async function discoverClaudeModels(input: { path: string; env: NodeJS.ProcessEnv }, timeoutMs: number, suggestions: HarnessModel[]) {
  const builtin = { source: "builtin" as const, models: suggestions };
  const { env, path } = input;
  if (env.ANTHROPIC_BASE_URL || env.CLAUDE_CODE_OAUTH_TOKEN || env.ANTHROPIC_AUTH_TOKEN
    || env.CLAUDE_CODE_USE_BEDROCK || env.CLAUDE_CODE_USE_VERTEX || env.CLAUDE_CODE_USE_FOUNDRY) return builtin;
  const cwd = await mkdtemp(join(tmpdir(), "flywheel-claude-models-"));
  const deadline = Date.now() + timeoutMs;
  const remaining = () => Math.max(1, deadline - Date.now());
  const run = (args: string[]) => execHarness(path, args, { env, cwd, timeout: remaining(), maxBuffer: 65536, killSignal: "SIGKILL" });
  const error = "Couldn’t read model choices from Claude Code.";
  try {
    // Both auth methods verified on 2.1.218, 2.1.357 and 2.1.358. Version 1.0.112
    // also answers initialize but gives signed-out clients choices without any account provenance.
    const version = (await run(["--version"])).stdout.trim().match(/^(\d+\.\d+\.\d+) \(Claude Code\)$/)?.[1];
    if (!version || !semver.satisfies(version, ">=2.1.218 <3")) return builtin;
    const status = await run(["auth", "status", "--json"]).catch((e: { code?: number; stdout?: string }) => {
      if (e.code === 1 && e.stdout) return { stdout: e.stdout };
      throw new Error(error);
    });
    const auth: SignIn = JSON.parse(status.stdout);
    if (!auth.loggedIn || auth.apiProvider !== "firstParty") return builtin;
    const apiKey = auth.authMethod === "api_key" && auth.apiKeySource === "ANTHROPIC_API_KEY" && Boolean(env.ANTHROPIC_API_KEY);
    const subscription = auth.authMethod === "claude.ai" && !env.ANTHROPIC_API_KEY && Boolean(auth.email);
    if (!apiKey && !subscription) return builtin;
    if (subscription) {
      const file = join(env.CLAUDE_CONFIG_DIR ?? env.HOME ?? homedir(), ".claude.json");
      const selected = readClaudeAccount(file);
      if (!selected || selected.email !== auth.email || selected.organizationId !== auth.orgId) return builtin;
    }
    const models = await exchangeModelMetadata({
      path, env, cwd, timeoutMs: remaining(), error,
      args: ["--print", "--verbose", "--input-format", "stream-json", "--output-format", "stream-json",
        "--safe-mode", "--strict-mcp-config", "--no-session-persistence", "--permission-mode", "default",
        "--max-turns", "1", "--tools", "", "--setting-sources", ""],
      start(send) { send({ type: "control_request", request_id: "flywheel-models", request: { subtype: "initialize" } }); },
      response(msg) {
        if (msg.type !== "control_response") return;
        const response = msg.response as { request_id?: string; subtype?: string; response?: {
          account?: ControlAccount; models?: unknown;
        } } | undefined;
        if (response?.request_id !== "flywheel-models") return;
        const data = response.response;
        const account = data?.account;
        if (response.subtype !== "success" || account?.apiProvider !== "firstParty" || !Array.isArray(data?.models)) throw new Error(error);
        if (apiKey ? account.apiKeySource !== "ANTHROPIC_API_KEY" : !account.subscriptionType || account.email !== auth.email
          || !account.organization || ![auth.orgName, auth.orgId].includes(account.organization)) throw new Error(error);
        return data.models.map(row => advertisedModel(row.value === "default" ? row.resolvedModel : row.value, row.description));
      },
    });
    return { source: "cli" as const, models, observedAt: new Date().toISOString() };
  } catch { throw new Error(error); }
  finally { await rm(cwd, { recursive: true, force: true }); }
}
