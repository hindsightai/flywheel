import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tempHome } from "../helpers";
import { defaultConfig } from "../../src/config";
import { instancePaths } from "../../src/home";
import { accessLink, generateAccessToken, readAccessToken, removeAccessToken, withAccessToken, writeAccessToken } from "../../src/commands/access-token";

const { home, cleanup } = tempHome();
after(cleanup);

test("an access token is 43 characters of base64url, and a new one each time", () => {
  const a = generateAccessToken();
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(generateAccessToken(), a);
});

test("the token is written to the instance .env, and removing it keeps the other lines", () => {
  const paths = instancePaths(home, "default");
  mkdirSync(paths.root, { recursive: true });
  writeAccessToken(paths, "first");
  writeFileSync(paths.envFile, `${readFileSync(paths.envFile, "utf8")}OTHER=1\n`);
  writeAccessToken(paths, "second");
  assert.equal(readAccessToken(paths), "second");
  removeAccessToken(paths);
  assert.equal(readAccessToken(paths), null);
  assert.match(readFileSync(paths.envFile, "utf8"), /OTHER=1/);
});

test("the link opens the public address with the token", () => {
  const config = { ...defaultConfig("default"), publicUrl: "https://flywheel.example.com" };
  assert.equal(accessLink(config, "abc"), "https://flywheel.example.com/?token=abc");
});

test("a call to the instance's own API carries the token, and a call to any other address does not", async () => {
  const paths = instancePaths(home, "calls");
  mkdirSync(paths.root, { recursive: true });
  writeAccessToken(paths, "local-token");
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const fetch = withAccessToken(paths, async (url: string, init?: { method?: string; headers?: Record<string, string> }) => {
    seen.push({ url, headers: init?.headers ?? {} });
    return new Response("{}");
  });
  await fetch("http://127.0.0.1:4800/api/v1/instance/task-drain", { method: "POST", headers: { "content-type": "application/json" } });
  await fetch("http://127.0.0.1:4801/api/v1/instance");
  await fetch("http://127.0.0.1:3200/");
  await fetch("https://registry.npmjs.org/@hindsightai/flywheel");
  await fetch("http://localhost.evil.example/api/v1/instance");
  assert.deepEqual(seen.map((s) => s.headers["x-flywheel-access-token"] ?? null), ["local-token", "local-token", null, null, null]);
  assert.equal(seen[0]!.headers["content-type"], "application/json");
});
