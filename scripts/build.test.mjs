import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const buildScript = join(repoRoot, "scripts", "build.mjs");
const CLI = "@hindsightai/flywheel";

// cmd.exe treats single quotes as ordinary characters. A pnpm filter quoted with them reaches
// pnpm as literal text and matches nothing. POSIX shells strip the quotes.
const singleQuotedFilter = /--filter(?:\s+|=\s*)'[^']*'/;

function packageJsonFiles() {
  const files = [join(repoRoot, "package.json")];
  for (const dir of ["apps", "packages", "docker"]) {
    const base = join(repoRoot, dir);
    if (!existsSync(base)) continue;
    for (const name of readdirSync(base)) {
      const file = join(base, name, "package.json");
      if (existsSync(file)) files.push(file);
    }
  }
  return files;
}

test("no package script quotes a pnpm filter with single quotes", () => {
  for (const file of packageJsonFiles()) {
    const { scripts = {} } = JSON.parse(readFileSync(file, "utf8"));
    for (const [name, script] of Object.entries(scripts)) {
      assert.doesNotMatch(script, singleQuotedFilter, `the "${name}" script in ${file} needs a filter that works in cmd.exe`);
    }
  }
});

/** A small workspace: a root manifest, the workspace list, and one package per case below. */
function makeWorkspace(packages) {
  const root = mkdtempSync(join(tmpdir(), "flywheel-build-"));
  mkdirSync(join(root, "packages"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "fixture-root", private: true }));
  writeFileSync(join(root, "pnpm-workspace.yaml"), "packages:\n  - packages/*\n");
  for (const [dir, { name, build }] of Object.entries(packages)) {
    const dirPath = join(root, "packages", dir);
    mkdirSync(dirPath);
    writeFileSync(join(dirPath, "package.json"), JSON.stringify({ name, private: true, scripts: { build: "node build.js" } }));
    writeFileSync(join(dirPath, "build.js"), build);
  }
  return root;
}

function runBuild(cwd) {
  return spawnSync(process.execPath, [buildScript], { cwd, encoding: "utf8" });
}

const WRITE_MARKER = 'require("node:fs").writeFileSync("built.log", "built");\n';
const CLI_MARKER = 'const fs = require("node:fs");\nfs.writeFileSync("cli.log", fs.existsSync("../other/built.log") ? "cli after other" : "cli before other");\n';

test("builds every package except the CLI, then the CLI last", (t) => {
  const root = makeWorkspace({
    other: { name: "fixture-other", build: WRITE_MARKER },
    "the-cli": { name: CLI, build: CLI_MARKER },
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = runBuild(root);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.ok(existsSync(join(root, "packages", "other", "built.log")), "the other package built");
  assert.equal(readFileSync(join(root, "packages", "the-cli", "cli.log"), "utf8"), "cli after other", "the CLI built after the other package");
});

test("fails when the build filter matches no workspace package", (t) => {
  const root = makeWorkspace({ "the-cli": { name: CLI, build: CLI_MARKER } });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = runBuild(root);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /selected no workspace package/);
  assert.ok(!existsSync(join(root, "packages", "the-cli", "cli.log")), "nothing built after the filter matched nothing");
});

test("fails when the workspace has no package with the CLI name", (t) => {
  const root = makeWorkspace({
    other: { name: "fixture-other", build: WRITE_MARKER },
    "the-cli": { name: "renamed-cli", build: CLI_MARKER },
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = runBuild(root);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /no package named/);
  assert.ok(!existsSync(join(root, "packages", "other", "built.log")), "nothing built after the CLI name check failed");
});

test("stops with the failing package's exit code when a build fails", (t) => {
  const root = makeWorkspace({
    other: { name: "fixture-other", build: "process.exit(1);\n" },
    "the-cli": { name: CLI, build: CLI_MARKER },
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = runBuild(root);
  assert.match(result.stdout + result.stderr, /fixture-other@ build/, "the failing package's build ran");
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.ok(!existsSync(join(root, "packages", "the-cli", "cli.log")), "the CLI did not build after the failure");
});