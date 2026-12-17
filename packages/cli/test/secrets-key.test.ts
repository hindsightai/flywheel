import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { tempHome } from "./helpers";
import { instancePaths } from "../src/home";
import { ensureSecretsKey } from "../src/secrets-key";

const { home, cleanup } = tempHome();
after(cleanup);

test("ensureSecretsKey writes 32 random bytes as hex with mode 0600 once and keeps it afterwards", () => {
  const paths = instancePaths(home, "default");
  const first = ensureSecretsKey(paths);
  assert.equal(first.created, true);
  const hex = readFileSync(paths.secretsKey, "utf8").trim();
  assert.match(hex, /^[0-9a-f]{64}$/);
  assert.equal(statSync(paths.secretsKey).mode & 0o777, 0o600);
  const second = ensureSecretsKey(paths);
  assert.equal(second.created, false);
  assert.equal(readFileSync(paths.secretsKey, "utf8").trim(), hex);
});
