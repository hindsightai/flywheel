import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tempHome } from "../helpers";
import { defaultConfig } from "../../src/config";
import { instancePaths } from "../../src/home";
import { accessLink, generateAccessToken, readAccessToken, removeAccessToken, writeAccessToken } from "../../src/commands/access-token";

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
