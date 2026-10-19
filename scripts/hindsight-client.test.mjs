import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { assertLinked, clientDir, distState, ensureBuilt, LINK_PATH } from "./hindsight-client.mjs";

function fakeClient({ dist = true, generated = true, builtAt = 2000, sourceAt = 1000, tsup = true, src = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hos-hs-client-"));
  writeFileSync(join(dir, "package.json"), '{"name":"@vectorize-io/hindsight-client","version":"0.9.2"}');
  if (src) {
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "index.ts"), "export {};");
  }
  if (generated) {
    mkdirSync(join(dir, "generated"));
    writeFileSync(join(dir, "generated", "sdk.gen.ts"), "export {};");
  }
  if (tsup) {
    mkdirSync(join(dir, "node_modules", ".bin"), { recursive: true });
    writeFileSync(join(dir, "node_modules", ".bin", "tsup"), "");
  }
  if (dist) {
    mkdirSync(join(dir, "dist"));
    for (const f of ["index.mjs", "index.js", "index.d.ts"]) writeFileSync(join(dir, "dist", f), "");
  }
  // Seconds since the epoch; source and dist get distinct mtimes so staleness is unambiguous.
  for (const f of ["package.json", ...(src ? ["src/index.ts"] : []), ...(generated ? ["generated/sdk.gen.ts"] : [])]) utimesSync(join(dir, f), sourceAt, sourceAt);
  if (dist) for (const f of ["index.mjs", "index.js", "index.d.ts"]) utimesSync(join(dir, "dist", f), builtAt, builtAt);
  return dir;
}

test("clientDir is <parent of HOS_HINDSIGHT_SOURCE_DIR>/hindsight-clients/typescript", () => {
  assert.equal(clientDir({}, "/repo/hindsight-os"), "/repo/hindsight/hindsight-clients/typescript");
  assert.equal(clientDir({ HOS_HINDSIGHT_SOURCE_DIR: "/src/hs/hindsight-api-slim" }, "/repo/hindsight-os"), "/src/hs/hindsight-clients/typescript");
});

test("distState reports absent, ungenerated, missing, stale, and fresh", () => {
  assert.equal(distState(join(tmpdir(), "definitely-not-a-checkout")), "absent");
  assert.equal(distState(fakeClient({ generated: false })), "ungenerated");
  assert.equal(distState(fakeClient({ dist: false })), "missing");
  assert.equal(distState(fakeClient({ builtAt: 1000, sourceAt: 2000 })), "stale");
  assert.equal(distState(fakeClient({ builtAt: 2000, sourceAt: 1000 })), "fresh");
});

test("distState dates a client without src/ from generated/ and package.json instead of failing", () => {
  assert.equal(distState(fakeClient({ src: false, builtAt: 2000, sourceAt: 1000 })), "fresh");
  assert.equal(distState(fakeClient({ src: false, builtAt: 1000, sourceAt: 2000 })), "stale");
});

/** A repo next to a `hindsight` checkout, with pnpm's link in place: <parent>/{hindsight-os, hindsight}. */
function fakeRepo({ checkout = true } = {}) {
  const parent = mkdtempSync(join(tmpdir(), "hos-link-"));
  const repo = join(parent, "hindsight-os");
  if (checkout) mkdirSync(join(parent, "hindsight", "hindsight-clients", "typescript"), { recursive: true });
  mkdirSync(join(repo, dirname(LINK_PATH)), { recursive: true });
  symlinkSync(join("..", "..", "..", "..", "..", "hindsight", "hindsight-clients", "typescript"), join(repo, LINK_PATH));
  return repo;
}

test("assertLinked accepts a link that resolves to the client directory", () => {
  const repo = fakeRepo();
  assert.doesNotThrow(() => assertLinked(clientDir({}, repo), repo));
});

test("assertLinked explains a dangling link and a source dir that disagrees with the link", () => {
  const dangling = fakeRepo({ checkout: false });
  assert.throws(() => assertLinked(clientDir({}, dangling), dangling), (err) => {
    assert.match(err.message, /dangles/);
    assert.match(err.message, /ln -s \/path\/to\/hindsight .*\/hindsight\b/);
    assert.match(err.message, /HOS_HINDSIGHT_SOURCE_DIR/);
    return true;
  });

  const repo = fakeRepo();
  const elsewhere = join(mkdtempSync(join(tmpdir(), "hos-other-")), "hindsight-api-slim");
  assert.throws(() => assertLinked(clientDir({ HOS_HINDSIGHT_SOURCE_DIR: elsewhere }, repo), repo), (err) => {
    assert.match(err.message, /resolves the Hindsight TypeScript client to\n {2}.*hos-other-.*typescript\nbut the pnpm link/);
    assert.match(err.message, /HOS_HINDSIGHT_SOURCE_DIR/);
    return true;
  });
});

test("ensureBuilt builds when missing or stale, installs first only without tsup, and is a no-op when fresh", () => {
  const log = () => {};
  const calls = [];
  const run = (args, cwd) => {
    calls.push(args.join(" "));
    if (args[0] === "run") {
      mkdirSync(join(cwd, "dist"), { recursive: true });
      for (const f of ["index.mjs", "index.js", "index.d.ts"]) writeFileSync(join(cwd, "dist", f), "");
    }
    return 0;
  };

  assert.deepEqual(ensureBuilt(fakeClient({ builtAt: 2000, sourceAt: 1000 }), { run, log }), { state: "fresh", action: "none" });
  assert.deepEqual(calls, []);

  assert.deepEqual(ensureBuilt(fakeClient({ dist: false }), { run, log }), { state: "missing", action: "built" });
  assert.deepEqual(calls, ["run build"]);

  calls.length = 0;
  assert.deepEqual(ensureBuilt(fakeClient({ builtAt: 1000, sourceAt: 2000, tsup: false }), { run, log }), { state: "stale", action: "built" });
  assert.deepEqual(calls, ["install --no-audit --no-fund", "run build"]);
});

test("ensureBuilt explains an absent checkout and a failed build", () => {
  const log = () => {};
  assert.throws(() => ensureBuilt(join(tmpdir(), "nope"), { run: () => 0, log }), /git clone/);
  assert.throws(() => ensureBuilt(fakeClient({ dist: false }), { run: () => 1, log }), /npm run build failed/);
});
