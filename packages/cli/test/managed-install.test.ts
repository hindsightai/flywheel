import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempHome } from "./helpers";
import { instancePaths } from "../src/home";
import { activateManagedCli, installManagedCli, isEphemeralNpx, managedManifest, packageRoot, pruneManagedCli, readManifest, stageManagedCli } from "../src/managed-install";

const { home, cleanup } = tempHome();
after(cleanup);

test("isEphemeralNpx recognises an npx cache path", () => {
  assert.equal(isEphemeralNpx("/Users/x/.npm/_npx/abc/node_modules/hindsight-os/dist/index.js"), true);
  assert.equal(isEphemeralNpx("/Users/x/.hindsight-os/bin/hindsight-os"), false);
});

test("packageRoot is the directory holding this package's package.json, bundled or not", () => {
  // Whatever installManagedCli is handed has to be a package root; `npx` and the service install both use this one.
  assert.equal(readFileSync(join(packageRoot(), "package.json"), "utf8").includes('"hindsight-os"'), true);
});

test("installManagedCli copies dist, installs dependencies in the staged copy, and writes an executable shim plus a manifest", () => {
  const paths = instancePaths(home, "default");
  const root = packageRoot();
  // The workspace has no dist/ until `pnpm build`; the copy only needs it to exist.
  mkdirSync(join(root, "dist"), { recursive: true });
  const installedIn: string[] = [];
  const result = installManagedCli(paths, {
    version: "0.1.0",
    packageRoot: root,
    installDependencies: (dir) => {
      installedIn.push(dir);
      assert.ok(existsSync(join(dir, "dist")), "the copy is complete before npm runs in it");
      assert.ok(existsSync(join(dir, "package.json")));
      assert.ok(!existsSync(paths.managedCli), "the shim moves only after the install succeeds");
    },
  });
  assert.equal(result.version, "0.1.0");
  assert.equal(installedIn.length, 1);
  assert.ok(existsSync(paths.managedCli));
  assert.equal(statSync(paths.managedCli).mode & 0o111, 0o111);
  assert.match(readFileSync(paths.managedCli, "utf8"), /lib\/0\.1\.0\/dist\/index\.js/);
  assert.deepEqual(readManifest(paths), { version: "0.1.0", installedAt: readManifest(paths)!.installedAt });
});

test("a failed dependency install leaves the shim and the installed version as they were", () => {
  const paths = instancePaths(home, "failed-install");
  const root = packageRoot();
  mkdirSync(join(root, "dist"), { recursive: true });
  installManagedCli(paths, { version: "0.1.0", packageRoot: root, installDependencies: () => {} });
  const shim = readFileSync(paths.managedCli, "utf8");
  assert.throws(() => installManagedCli(paths, { version: "0.2.0", packageRoot: root, installDependencies: () => { throw new Error("no network"); } }), /no network/);
  assert.equal(readFileSync(paths.managedCli, "utf8"), shim);
  assert.equal(readManifest(paths)?.version, "0.1.0");
  assert.ok(!existsSync(join(paths.home, "lib", "0.2.0")));
  assert.deepEqual(readdirSync(join(paths.home, "lib")).filter((name) => name.includes("staging")), []);
});

test("a managed manifest keeps runtime dependencies and drops what npm refuses", () => {
  const manifest = JSON.parse(managedManifest(JSON.stringify({ name: "x", version: "1.0.0", dependencies: { next: "1" }, devDependencies: { y: "workspace:*" }, scripts: { build: "z" } }))) as Record<string, unknown>;
  assert.deepEqual(manifest, { name: "x", version: "1.0.0", dependencies: { next: "1" } });
});

test("installManagedCli says what to do when there is nothing built to install", () => {
  const paths = instancePaths(home, "unbuilt");
  const root = join(home, "unbuilt-package");
  mkdirSync(root, { recursive: true });
  assert.throws(() => installManagedCli(paths, { version: "0.1.0", packageRoot: root }), /no built copy to install.*pnpm build.*--no-service/s);
});

/** A package root with a built dist/, so a test can stage a version without the workspace build. */
function builtPackage(name: string): string {
  const root = join(home, name);
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist", "index.js"), "");
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "x", version: "0.0.0" }));
  return root;
}

test("stageManagedCli writes lib/<version> and changes neither the shim nor the manifest", () => {
  const paths = instancePaths(home, "stage");
  const root = builtPackage("stage-package");
  installManagedCli(paths, { version: "0.1.0", packageRoot: root, installDependencies: () => {} });
  const shim = readFileSync(paths.managedCli, "utf8");
  const manifest = readFileSync(join(paths.home, "lib", "manifest.json"), "utf8");
  stageManagedCli(paths, { version: "0.2.0", packageRoot: root, installDependencies: () => {} });
  assert.ok(existsSync(join(paths.home, "lib", "0.2.0", "dist", "index.js")));
  assert.equal(readFileSync(paths.managedCli, "utf8"), shim);
  assert.equal(readFileSync(join(paths.home, "lib", "manifest.json"), "utf8"), manifest);
});

test("activateManagedCli points the shim at the version and records the one it replaced as previous", () => {
  const stageHome = join(home, "activate");
  const paths = instancePaths(stageHome, "default");
  const root = builtPackage("activate-package");
  installManagedCli(paths, { version: "0.1.0", packageRoot: root, installDependencies: () => {} });
  stageManagedCli(paths, { version: "0.2.0", packageRoot: root, installDependencies: () => {} });
  const manifest = activateManagedCli(paths, "0.2.0");
  assert.equal(manifest.version, "0.2.0");
  assert.equal(manifest.previous, "0.1.0");
  assert.deepEqual(readManifest(paths), manifest);
  assert.match(readFileSync(paths.managedCli, "utf8"), /lib\/0\.2\.0\/dist\/index\.js/);

  // A rollback clears previous, so a second rollback does not go forward again.
  const back = activateManagedCli(paths, "0.1.0", { previous: null });
  assert.equal(back.version, "0.1.0");
  assert.equal(back.previous, undefined);
  assert.match(readFileSync(paths.managedCli, "utf8"), /lib\/0\.1\.0\/dist\/index\.js/);
});

test("activateManagedCli refuses a version that was never staged", () => {
  const paths = instancePaths(join(home, "unstaged"), "default");
  assert.throws(() => activateManagedCli(paths, "9.9.9"), /9\.9\.9 is not installed/);
  assert.ok(!existsSync(paths.managedCli));
});

test("pruneManagedCli keeps the newest versions and never deletes the current or the previous one", () => {
  const paths = instancePaths(join(home, "prune"), "default");
  const lib = join(paths.home, "lib");
  for (const v of ["0.1.0", "0.2.0", "0.3.0", "0.4.0", "0.5.0", "0.6.0-next.1"]) mkdirSync(join(lib, v, "dist"), { recursive: true });
  // The current version is old here: a rollback can leave it so.
  writeFileSync(join(lib, "manifest.json"), JSON.stringify({ version: "0.2.0", installedAt: new Date().toISOString(), previous: "0.1.0" }));
  const removed = pruneManagedCli(paths, 3);
  assert.deepEqual(removed.sort(), ["0.3.0"]);
  assert.deepEqual(readdirSync(lib).sort(), ["0.1.0", "0.2.0", "0.4.0", "0.5.0", "0.6.0-next.1", "manifest.json"]);
});
