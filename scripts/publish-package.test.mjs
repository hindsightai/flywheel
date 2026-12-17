import { test } from "node:test";
import assert from "node:assert/strict";
import { channelOf, publishOnce } from "./publish-package.mjs";

const NAME = "@hindsightai/flywheel";

/** A fake npm. `answers` maps "view" and "publish" to a list of results, taken in order. */
function fakeNpm(answers) {
  const calls = [];
  const run = (command, args) => {
    calls.push([command, ...args].join(" "));
    const next = answers[args[0]].shift();
    assert.ok(next, `no answer left for npm ${args[0]}`);
    return { code: 0, stdout: "", stderr: "", ...next };
  };
  return { run, calls };
}

function publish(answers, version = "0.1.1-next.42") {
  const npm = fakeNpm(answers);
  const lines = [];
  const result = publishOnce({ run: npm.run, log: (l) => lines.push(l), name: NAME, version, tarball: "/tmp/p.tgz" });
  return { result, calls: npm.calls, lines };
}

test("a pre-release goes to next and a release goes to latest", () => {
  assert.equal(channelOf("0.1.1-next.42"), "next");
  assert.equal(channelOf("0.1.1"), "latest");
});

test("publishes when the registry does not have the version", () => {
  const { result, calls, lines } = publish({ view: [{ stdout: "" }], publish: [{}] });
  assert.equal(result, "published");
  assert.deepEqual(calls, [`npm view ${NAME}@0.1.1-next.42 version`, "npm publish /tmp/p.tgz --tag next --loglevel=error"]);
  assert.match(lines[0], /Published .*0\.1\.1-next\.42 to the next channel/);
});

test("publishes the first version of a package that the registry does not know", () => {
  const { result } = publish({ view: [{ code: 1, stderr: "npm error code E404\nnpm error 404 Not Found" }], publish: [{}] });
  assert.equal(result, "published");
});

test("skips the publish when the registry has that exact version, as on a re-run", () => {
  const { result, calls, lines } = publish({ view: [{ stdout: "0.1.1-next.42\n" }], publish: [] });
  assert.equal(result, "skipped");
  assert.equal(calls.length, 1);
  assert.match(lines[0], /registry has .*0\.1\.1-next\.42\. The publish is skipped/);
});

test("skips after a 409 when another run published the version first", () => {
  const conflict = { code: 1, stderr: "npm error code E409\nnpm error 409 Conflict - PUT ... - Cannot publish over existing version" };
  const { result, lines } = publish({ view: [{ stdout: "" }, { stdout: "0.1.1-next.42\n" }], publish: [conflict] });
  assert.equal(result, "skipped");
  assert.match(lines[0], /Another run published/);
});

test("fails on a 409 when the registry still does not have the version", () => {
  const conflict = { code: 1, stderr: "npm error code E409" };
  assert.throws(() => publish({ view: [{ stdout: "" }, { stdout: "" }], publish: [conflict] }), /npm publish .* failed/);
});

test("fails when the publish fails for another reason", () => {
  assert.throws(() => publish({ view: [{ stdout: "" }], publish: [{ code: 1, stderr: "npm error code E401" }] }), /E401/);
});

test("fails when the registry cannot be asked", () => {
  assert.throws(() => publish({ view: [{ code: 1, stderr: "npm error code E401" }], publish: [] }), /npm view .* failed/);
});

test("does not take a different version for the one asked", () => {
  const { result } = publish({ view: [{ stdout: "0.1.1-next.4\n" }], publish: [{}] });
  assert.equal(result, "published");
});
