import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeExec, tempHome } from "./helpers";
import { setUpHarnesses, writeEnvValue, type HarnessSetupDeps } from "../src/harness-setup";

const { home, cleanup } = tempHome();
after(cleanup);

function deps(input: { chosen: string[]; table?: Parameters<typeof fakeExec>[0]; secret?: string | null; yes?: boolean; afterTerminal?: () => void; terminalCode?: number }) {
  const said: string[] = [];
  const terminal: string[] = [];
  const exec = fakeExec(input.table ?? {});
  const d: HarnessSetupDeps = {
    exec,
    say: (line) => said.push(line),
    choose: async () => input.chosen,
    confirm: async () => input.yes ?? true,
    askSecret: async () => input.secret ?? null,
    runInTerminal: async (file, args) => {
      terminal.push([file, ...args].join(" "));
      input.afterTerminal?.();
      return input.terminalCode ?? 0;
    },
  };
  return { d, said, terminal };
}

const signedIn = { stdout: JSON.stringify({ loggedIn: true }) };

test("a choice with its binary missing asks, then installs it", async () => {
  const { d, terminal } = deps({ chosen: ["claude-subscription"] });
  await setUpHarnesses(join(home, "a.env"), d);
  assert.deepEqual(terminal, ["npm install -g @anthropic-ai/claude-code", "claude auth login --claudeai"]);
});

test("a no to the install skips that harness and says how", async () => {
  const { d, terminal, said } = deps({ chosen: ["claude-subscription"], yes: false });
  assert.equal(await setUpHarnesses(join(home, "b.env"), d), false);
  assert.deepEqual(terminal, []);
  assert.match(said.join(), /npm install -g @anthropic-ai\/claude-code/);
});

test("a harness already signed in runs no sign-in", async () => {
  const { d, terminal } = deps({ chosen: ["claude-subscription"], table: { "claude --version": {}, "claude auth status": signedIn } });
  assert.equal(await setUpHarnesses(join(home, "c.env"), d), true);
  assert.deepEqual(terminal, []);
});

test("a sign-in runs in the terminal and is checked afterwards", async () => {
  const table: Parameters<typeof fakeExec>[0] = { "codex --version": {}, "codex login status": { code: 1 } };
  const { d, terminal, said } = deps({ chosen: ["codex-subscription"], table, afterTerminal: () => (table["codex login status"] = { stdout: "Logged in using ChatGPT" }) });
  assert.equal(await setUpHarnesses(join(home, "d.env"), d), true);
  assert.deepEqual(terminal, ["codex login --device-auth"]);
  assert.match(said.join(), /Codex is signed in/);
});

test("a failed sign-in says so and the install goes on", async () => {
  const { d, said } = deps({ chosen: ["codex-subscription"], table: { "codex --version": {}, "codex login status": { code: 1 } }, terminalCode: 1 });
  assert.equal(await setUpHarnesses(join(home, "e.env"), d), false);
  assert.match(said.join(), /sign in from the web app/);
});

test("a key goes to the env file with mode 0600, the file's other lines stay, and the key is never said", async () => {
  const file = join(home, "f.env");
  writeFileSync(file, "FLYWHEEL_LOG_LEVEL=warn\n");
  const { d, said } = deps({ chosen: ["claude-key"], table: { "claude --version": {} }, secret: "sk-test-value" });
  assert.equal(await setUpHarnesses(file, d), true);
  assert.equal(readFileSync(file, "utf8"), "FLYWHEEL_LOG_LEVEL=warn\nFLYWHEEL_CLAUDE_API_KEY=sk-test-value\n");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(!said.join().includes("sk-test-value"));
});

test("Codex uses its own key while preserving the memory service's OpenAI key", async () => {
  const file = join(home, "codex-key.env");
  writeEnvValue(file, "OPENAI_API_KEY", "memory-fixture");
  const { d } = deps({ chosen: ["codex-key"], table: { "codex --version": {} }, secret: "codex-fixture" });
  assert.equal(await setUpHarnesses(file, d), true);
  assert.equal(readFileSync(file, "utf8"), "OPENAI_API_KEY=memory-fixture\nCODEX_API_KEY=codex-fixture\n");
});

test("writing a key again replaces its line, and a value the env file cannot hold is refused", () => {
  const file = join(home, "g.env");
  writeEnvValue(file, "OPENAI_API_KEY", "one");
  writeEnvValue(file, "OPENAI_API_KEY", "two");
  assert.equal(readFileSync(file, "utf8"), "OPENAI_API_KEY=two\n");
  assert.throws(() => writeEnvValue(file, "OPENAI_API_KEY", "has space"), /space/);
});

test("selecting a Claude subscription clears the instance harness key only after sign-in succeeds", async () => {
  const file = join(home, "switch.env");
  writeFileSync(file, "FLYWHEEL_CLAUDE_API_KEY=chosen\nANTHROPIC_API_KEY=legacy\n");
  const table = { "claude --version": {}, "claude auth status": { stdout: '{"loggedIn":false}' } };
  const { d } = deps({ chosen: ["claude-subscription"], table });
  assert.equal(await setUpHarnesses(file, d), false);
  assert.match(readFileSync(file, "utf8"), /FLYWHEEL_CLAUDE_API_KEY=chosen/);
  table["claude auth status"] = signedIn;
  assert.equal(await setUpHarnesses(file, d), true);
  assert.equal(readFileSync(file, "utf8"), "ANTHROPIC_API_KEY=legacy\n");
});

test("an existing installation can explicitly reuse its saved Anthropic key without exposing it", async () => {
  const file = join(home, "prior-install.env");
  writeFileSync(file, "ANTHROPIC_API_KEY=old-secret\n");
  const { d, said } = deps({ chosen: ["claude-key"], table: { "claude --version": {} }, secret: "" });
  assert.equal(await setUpHarnesses(file, d), true);
  assert.match(readFileSync(file, "utf8"), /^FLYWHEEL_CLAUDE_API_KEY=old-secret$/m);
  assert.ok(!said.join().includes("old-secret"));
});

test("service readiness checks every configured harness, including an absent one", async () => {
  const { verifyHarnesses } = await import("../src/harness-setup");
  const probe = async () => Response.json({ items: [{ kind: "claude_local", status: "ready", adapter: true }] });
  await verifyHarnesses(4800, ["claude_local"], probe);
  await assert.rejects(verifyHarnesses(4800, ["claude_local", "codex_local"], probe), /Codex/);
  await assert.rejects(verifyHarnesses(4800, ["claude_local"], async () => new Response(null, { status: 401 })), /401/);
});
