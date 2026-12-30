import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCodexLocalAdapter } from "../../../src/adapters/codex-local";

const homes: string[] = [];
afterEach(async () => Promise.all(homes.splice(0).map(path => rm(path, { recursive: true, force: true }))));

async function probe(mode: string, apiKey = false) {
  const home = await mkdtemp(join(tmpdir(), "flywheel-model-protocol-"));
  homes.push(home);
  const payload = Buffer.from(JSON.stringify({ email: "reader@example.test", "https://api.openai.com/auth": { chatgpt_account_id: "account" } })).toString("base64url");
  if (mode !== "no-scope") await writeFile(join(home, "auth.json"), JSON.stringify({ auth_mode: "chatgpt", tokens: {
    account_id: "account", id_token: `fixture.${payload}.fixture`, access_token: "test", refresh_token: "private",
  } }));
  await writeFile(join(home, "config.toml"), 'model_provider="unrelated"');
  const path = join(home, "codex");
  await writeFile(path, `#!${process.execPath}
const fs = require("node:fs");
if (process.argv[2] !== "app-server") process.exit(2);
const mode = process.env.PROBE_MODE;
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const { id, method, params } = JSON.parse(line);
  let result;
  if (method === "initialize") result = {};
  else if (method === "initialized") return;
  else if (method === "account/read") {
    const auth = JSON.parse(fs.readFileSync(process.env.CODEX_HOME + "/auth.json"));
    if (auth.tokens?.refresh_token || fs.existsSync(process.env.CODEX_HOME + "/config.toml")) process.exit(4);
    result = { account: { type: auth.OPENAI_API_KEY === "example" ? "apiKey" : "chatgpt", email:mode === "wrong-account" ? "other@example.test" : "reader@example.test" } };
  }
  else if (method === "model/list") {
    if (mode === "hang") return;
    if (mode === "bad") return console.log(JSON.stringify({ id, error: { message: "untrusted secret" } }));
    if (mode === "empty") result = { data: [], nextCursor: null };
    else if (!params.cursor) result = { data: [{id:"z", model:"z", description:"First", hidden:false}, {model:"hidden", hidden:true}], nextCursor: "page2" };
    else result = { data: [{id:"a", model:"a", description:"Last", hidden:false}], nextCursor: null };
  } else process.exit(3);
  console.log(JSON.stringify({ id, result }));
});`, { mode: 0o700 });
  return createCodexLocalAdapter({ probeTimeoutMs: mode === "hang" ? 200 : 3000 }).discoverModels!({
    path, env: { PATH: process.env.PATH, HOME: home, CODEX_HOME: home, PROBE_MODE: mode,
      ...(apiKey ? { CODEX_API_KEY: "example", PROBE_KEY: "yes" } : {}) },
  });
}

it.each([false, true])("uses the metadata protocol and preserves visible page order (explicit key %s)", async key => {
  expect(await probe("pages", key)).toMatchObject({ source: "cli", models: [{ id: "z", detail: "First" }, { id: "a", detail: "Last" }] });
});
it("accepts an authoritative empty list", async () => {
  expect(await probe("empty")).toMatchObject({ source: "cli", models: [] });
});
it.each(["bad", "hang", "wrong-account"])("rejects %s without reporting raw provider output", async mode => {
  await expect(probe(mode)).rejects.toThrow(/^Couldn’t read model choices from Codex\.$/);
});
it("keeps keyring-only sign-ins on unscoped suggestions", async () => {
  expect(await probe("no-scope")).toMatchObject({ source: "builtin" });
});
