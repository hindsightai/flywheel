import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeExec, tempHome } from "../test/helpers";
import { setUpImages, type ImageChoice, type ImageSetupDeps } from "./image-setup";

const { home, cleanup } = tempHome();
after(cleanup);

function deps(input: { envFile: string; choice?: ImageChoice; secret?: string | null; env?: NodeJS.ProcessEnv; table?: Parameters<typeof fakeExec>[0]; codex?: boolean }) {
  const said: string[] = [];
  let asked = 0;
  let codexRuns = 0;
  const d: ImageSetupDeps = {
    exec: fakeExec(input.table ?? {}),
    envFile: input.envFile,
    env: input.env ?? {},
    say: (line) => said.push(line),
    choose: async () => {
      asked += 1;
      return input.choice ?? "none";
    },
    askSecret: async () => input.secret ?? null,
    setUpCodex: async () => {
      codexRuns += 1;
      return input.codex ?? false;
    },
  };
  return { d, said, asked: () => asked, codexRuns: () => codexRuns };
}

test("a Gemini key the person types goes into the instance .env with mode 0600, and the step says the .env changed", async () => {
  const envFile = join(home, "a.env");
  const { d, said } = deps({ envFile, choice: "gemini", secret: " AIza-test \n" });
  assert.equal(await setUpImages(d), true);
  assert.equal(readFileSync(envFile, "utf8"), "GEMINI_API_KEY=AIza-test\n");
  assert.equal(statSync(envFile).mode & 0o777, 0o600);
  assert.match(said.join(), /Saved GEMINI_API_KEY/);
});

test("a machine with a Gemini key or a Codex sign-in is not asked", async () => {
  const inFile = join(home, "b.env");
  writeFileSync(inFile, "GEMINI_API_KEY=k\n");
  const fromFile = deps({ envFile: inFile });
  assert.equal(await setUpImages(fromFile.d), false);
  assert.equal(fromFile.asked(), 0);

  const fromEnv = deps({ envFile: join(home, "c.env"), env: { GEMINI_API_KEY: "k" } });
  await setUpImages(fromEnv.d);
  assert.equal(fromEnv.asked(), 0);

  const codex = deps({ envFile: join(home, "d.env"), table: { "codex login status": { stdout: "Logged in using ChatGPT" } } });
  await setUpImages(codex.d);
  assert.equal(codex.asked(), 0);
  assert.match(codex.said.join(), /Codex sign-in/);
});

test("no to images writes nothing and says how to set it up later", async () => {
  const envFile = join(home, "e.env");
  const { d, said } = deps({ envFile, choice: "none" });
  assert.equal(await setUpImages(d), false);
  assert.equal(existsSync(envFile), false);
  assert.match(said.join(), /hindsight-os onboard again/);
});

test("Codex runs its own setup and writes no key", async () => {
  const envFile = join(home, "f.env");
  const { d, said, codexRuns } = deps({ envFile, choice: "codex", codex: false });
  assert.equal(await setUpImages(d), false);
  assert.equal(codexRuns(), 1);
  assert.equal(existsSync(envFile), false);
  assert.match(said.join(), /Codex is not signed in/);
});

test("an empty key is skipped, and nothing is written", async () => {
  const envFile = join(home, "g.env");
  const { d, said } = deps({ envFile, choice: "gemini", secret: "  " });
  assert.equal(await setUpImages(d), false);
  assert.equal(existsSync(envFile), false);
  assert.match(said.join(), /Skipped GEMINI_API_KEY/);
});
