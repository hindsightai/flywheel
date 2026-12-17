import { test } from "node:test";
import assert from "node:assert/strict";
import { compareVersions } from "../src/version";

test("a pre-release is older than the same version without it", () => {
  assert.ok(compareVersions("0.2.0-next.1", "0.2.0") < 0);
  assert.ok(compareVersions("0.2.0", "0.2.0-next.1") > 0);
});

test("pre-release numbers and version parts compare as numbers", () => {
  assert.ok(compareVersions("0.2.0-next.9", "0.2.0-next.10") < 0);
  assert.ok(compareVersions("0.10.0", "0.9.1") > 0);
  assert.ok(compareVersions("1.0.0", "0.99.99") > 0);
});

test("equal versions compare as 0", () => {
  assert.equal(compareVersions("0.2.0", "0.2.0"), 0);
  assert.equal(compareVersions("0.2.0-next.3", "0.2.0-next.3"), 0);
});

test("a string that is not a version throws", () => {
  assert.throws(() => compareVersions("0.2", "0.2.0"), /Not a version: 0\.2/);
  assert.throws(() => compareVersions("0.2.0", "latest"), /Not a version: latest/);
});

test("only a -next.N pre-release is a version, the same as the release script makes", () => {
  assert.throws(() => compareVersions("0.2.0-alpha.3", "0.2.0-next.3"), /Not a version: 0\.2\.0-alpha\.3/);
});
