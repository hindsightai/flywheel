import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClaudeLocalAdapter } from "../../../src/adapters/claude-local";

const adapter = createClaudeLocalAdapter({ probeTimeoutMs: 3000 });
it("returns suggestions without starting a Claude turn for unverified sign-in methods", async () => {
  for (const env of [{ CLAUDE_CODE_OAUTH_TOKEN: "unverified" }, { ANTHROPIC_API_KEY: "example", ANTHROPIC_BASE_URL: "https://custom.invalid" }]) {
    expect(await adapter.discoverModels!({ path: "/no-executable", env })).toEqual({ source: "builtin", models: await adapter.listModels!({}) });
  }
});

it.each(["older", "empty", "current", "upgraded", "subscription", "wrong-account", "untracked", "signed-out"])("gates metadata-only initialization on version and identity (%s)", async mode => {
  const home = await mkdtemp(join(tmpdir(), "flywheel-claude-fixture-"));
  const path = join(home, "claude");
  try {
    if (mode !== "untracked") await writeFile(join(home, ".claude.json"), JSON.stringify({ oauthAccount: {
      accountUuid: "account", organizationUuid: "org-id", emailAddress: "reader@example.test",
    } }));
    await writeFile(path, `#!${process.execPath}
const mode = process.env.PROBE_MODE;
if (process.argv.includes("--version")) {
  console.log(mode === "older" ? "1.0.112 (Claude Code)" : mode === "upgraded" ? "2.1.358 (Claude Code)" : "2.1.218 (Claude Code)");
  process.exit(0);
}
const subscription = ["subscription", "wrong-account", "untracked"].includes(mode);
if (process.argv.includes("auth")) {
  console.log(JSON.stringify({ loggedIn:true, apiProvider:"firstParty", authMethod:subscription?"claude.ai":"api_key", apiKeySource:subscription?null:"ANTHROPIC_API_KEY", email:"reader@example.test", orgName:"example", orgId:"org-id" }));
  process.exit(0);
}
require("node:readline").createInterface({input:process.stdin}).on("line", line => {
  const msg = JSON.parse(line);
  if (mode === "older" || msg.type !== "control_request" || msg.request.subtype !== "initialize") process.exit(3);
  const account = subscription ? { apiProvider:"firstParty", subscriptionType:"example", organization:"example", email:mode === "wrong-account" ? "other@example.test" : "reader@example.test" } : { apiProvider:"firstParty", apiKeySource: mode === "signed-out" ? null : "ANTHROPIC_API_KEY" };
  const models = mode === "empty" ? [] : [{ value:"default", resolvedModel:"custom[1m]", description:"Available" }];
  console.log(JSON.stringify({ type:"control_response", response:{ subtype:"success", request_id:msg.request_id, response:{ account, models } } }));
});`, { mode: 0o700 });
    const result = adapter.discoverModels!({ path, env: { HOME: home, PATH: process.env.PATH, PROBE_MODE: mode, ...(["subscription", "wrong-account", "untracked"].includes(mode) ? {} : { ANTHROPIC_API_KEY: "example" }) } });
    if (mode === "signed-out" || mode === "wrong-account") await expect(result).rejects.toThrow("Couldn’t read model choices from Claude Code.");
    else if (mode === "older" || mode === "untracked") expect(await result).toMatchObject({ source: "builtin" });
    else expect(await result).toMatchObject({ source: "cli", models: mode === "empty" ? [] : [{ id: "custom[1m]", detail: "Available" }] });
  } finally { await rm(home, { recursive: true, force: true }); }
});
