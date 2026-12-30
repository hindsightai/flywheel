import { constants } from "node:fs";
import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { HarnessModel } from "@hindsightai/shared";
import { CODEX_MODELS } from "./models";
import { advertisedModel, exchangeModelMetadata } from "../model-metadata";

// Initialize and account/read establish the protocol and the login before requesting any pages.
// There is deliberately no thread, turn, tool, MCP, or interactive prompt in this conversation.
function readModels(path: string, env: NodeJS.ProcessEnv, cwd: string, email: string | null, timeoutMs: number): Promise<HarnessModel[]> {
  const args = ["app-server", "--listen", "stdio://", "-c", 'model_provider="openai"', "-c", 'cli_auth_credentials_store="file"'];
  const models = new Map<string, HarnessModel>();
  const cursors = new Set<string>();
  let id = 1;
  return exchangeModelMetadata({
    path, env, args, cwd, timeoutMs, error: "Couldn’t read model choices from Codex.",
    start(send) { send({ id, method: "initialize", params: { clientInfo: { name: "flywheel", title: null, version: "1" }, capabilities: null } }); },
    response(msg, send) {
      if (msg.id !== id) return;
      const result = msg.result;
      if (msg.error || !result || typeof result !== "object") throw new Error("Failed response");
      if (id === 1) {
        send({ method: "initialized" });
        send({ id: ++id, method: "account/read", params: { refreshToken: false } });
        return;
      }
      let cursor: string | null = null;
      if (id === 2) {
        const account = "account" in result ? result.account : null;
        const type = account && typeof account === "object" && "type" in account ? account.type : null;
        if (email === null ? type !== "apiKey" : type !== "chatgpt" || !account || typeof account !== "object"
          || !("email" in account) || account.email !== email) throw new Error("Unconfirmed account");
      } else {
        if (!("data" in result) || !Array.isArray(result.data)) throw new Error("Missing models");
        for (const model of result.data) {
          if (model?.hidden === true) continue;
          const item = advertisedModel(model?.model ?? model?.id, model?.description);
          models.set(item.id, item);
        }
        const next = "nextCursor" in result ? result.nextCursor : null;
        if (next === null) return [...models.values()];
        if (typeof next !== "string" || !next || cursors.has(next) || cursors.size >= 31) throw new Error("Invalid cursor");
        cursors.add(next);
        cursor = next;
      }
      send({ id: ++id, method: "model/list", params: { modelProvider: "openai", includeHidden: false, limit: 100, cursor } });
    },
  });
}

/** Runs ignore the operator's config. Copy only the credential that a file-backed run selects
 * into the private CLI home. A metadata process must never rotate the run's refresh token. */
async function savedLogin(file: string): Promise<{ auth: object; email: string | null } | null> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK).catch(() => null);
  if (!handle) return null;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || !stat.size || stat.size > 128 * 1024) return null;
    const bytes = Buffer.alloc(stat.size + 1);
    const read = await handle.read(bytes, 0, bytes.length, 0);
    if (read.bytesRead !== stat.size) return null;
    const data = JSON.parse(bytes.toString("utf8", 0, read.bytesRead));
    if ((!data.auth_mode || data.auth_mode === "apikey") && typeof data.OPENAI_API_KEY === "string" && data.OPENAI_API_KEY) {
      return { auth: { OPENAI_API_KEY: data.OPENAI_API_KEY }, email: null };
    }
    if (data.auth_mode !== "chatgpt") return null;
    const { account_id, id_token, access_token } = data.tokens;
    if (!account_id || typeof id_token !== "string" || typeof access_token !== "string" || !access_token) return null;
    const claims = JSON.parse(Buffer.from(id_token.split(".")[1] ?? "", "base64url").toString("utf8"));
    if (typeof claims.email !== "string" || !claims.email || claims["https://api.openai.com/auth"]?.chatgpt_account_id !== account_id) return null;
    return { email: claims.email, auth: { auth_mode: "chatgpt", last_refresh: data.last_refresh,
      tokens: { account_id, id_token, access_token, refresh_token: "" } } };
  } catch { return null; }
  finally { await handle.close(); }
}

export async function discoverCodexModels(input: { path: string; env: NodeJS.ProcessEnv }, timeoutMs: number) {
  const env = { ...input.env };
  const home = env.CODEX_HOME ?? join(env.HOME ?? homedir(), ".codex");
  const login = env.CODEX_API_KEY ? { auth: { OPENAI_API_KEY: env.CODEX_API_KEY }, email: null }
    : await savedLogin(join(home, "auth.json"));
  // A keyring-only sign-in has no independently checkable account revision.
  if (!login) return { source: "builtin" as const, models: CODEX_MODELS };
  delete env.OPENAI_API_KEY;
  delete env.CODEX_API_KEY;
  const cwd = await mkdtemp(join(tmpdir(), "flywheel-model-discovery-"));
  try {
    env.CODEX_HOME = cwd;
    await writeFile(join(cwd, "auth.json"), JSON.stringify(login.auth), { mode: 0o600, flag: "wx" });
    const models = await readModels(input.path, env, cwd, login.email, timeoutMs);
    return { source: "cli" as const, models, observedAt: new Date().toISOString() };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
