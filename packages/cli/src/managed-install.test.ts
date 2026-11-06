import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { tempHome } from "../test/helpers";
import { instancePaths } from "./home";
import { installManagedCli, isEphemeralNpx, managedManifest, packageRoot, readManifest } from "./managed-install";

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
