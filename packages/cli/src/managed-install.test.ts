import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempHome } from "../test/helpers";
import { instancePaths } from "./home";
import { installManagedCli, isEphemeralNpx, packageRoot, readManifest } from "./managed-install";

const { home, cleanup } = tempHome();
after(cleanup);
const platformPackage = `@embedded-postgres/${process.platform}-${process.arch}`;

test("isEphemeralNpx recognises an npx cache path", () => {
  assert.equal(isEphemeralNpx("/Users/x/.npm/_npx/abc/node_modules/hindsight-os/dist/index.js"), true);
  assert.equal(isEphemeralNpx("/Users/x/.hindsight-os/bin/hindsight-os"), false);
});

test("packageRoot is the directory holding this package's package.json, bundled or not", () => {
  // Whatever installManagedCli is handed has to be a package root; `npx` and the service install both use this one.
  assert.equal(readFileSync(join(packageRoot(), "package.json"), "utf8").includes('"hindsight-os"'), true);
});

test("installManagedCli copies this package's dist into <home>/lib/<version> with embedded-postgres from the pnpm store, and writes an executable shim plus a manifest", () => {
  const paths = instancePaths(home, "default");
  const root = packageRoot();
  // The workspace has no dist/ until `pnpm build`; the copy only needs it to exist.
  mkdirSync(join(root, "dist"), { recursive: true });
  const result = installManagedCli(paths, { version: "0.1.0", packageRoot: root });
  assert.equal(result.version, "0.1.0");
  assert.ok(existsSync(paths.managedCli));
  assert.equal(statSync(paths.managedCli).mode & 0o111, 0o111);
  assert.match(readFileSync(paths.managedCli, "utf8"), /lib\/0\.1\.0\/dist\/index\.js/);
  // Under pnpm both packages are symlinks into node_modules/.pnpm; the copy dereferences them.
  assert.ok(existsSync(join(paths.home, "lib", "0.1.0", "node_modules", "embedded-postgres", "package.json")));
  assert.ok(existsSync(join(paths.home, "lib", "0.1.0", "node_modules", platformPackage, "package.json")));
  assert.deepEqual(readManifest(paths), { version: "0.1.0", installedAt: readManifest(paths)!.installedAt });
});

test("installManagedCli says what to do when there is nothing built to install", () => {
  const paths = instancePaths(home, "unbuilt");
  const root = join(home, "unbuilt-package");
  mkdirSync(root, { recursive: true });
  assert.throws(() => installManagedCli(paths, { version: "0.1.0", packageRoot: root }), /no built copy to install.*pnpm build.*--no-service/s);
});

test("installManagedCli finds embedded-postgres when npx hoisted it next to the package instead of under it", () => {
  // npx's layout: <cache>/node_modules/{hindsight-os, embedded-postgres, @embedded-postgres/<platform>} — nothing under hindsight-os/node_modules.
  const paths = instancePaths(home, "hoisted");
  const cache = join(home, "_npx", "0123abcd", "node_modules");
  const packageRoot = join(cache, "hindsight-os");
  mkdirSync(join(packageRoot, "dist"), { recursive: true });
  writeFileSync(join(packageRoot, "dist", "index.js"), "// bundle\n");
  writeFileSync(join(packageRoot, "package.json"), JSON.stringify({ name: "hindsight-os", version: "0.1.0" }));
  for (const name of ["embedded-postgres", platformPackage]) {
    mkdirSync(join(cache, name), { recursive: true });
    writeFileSync(join(cache, name, "package.json"), JSON.stringify({ name, version: "18.4.0-beta.17", main: "index.js" }));
    writeFileSync(join(cache, name, "index.js"), "module.exports = {};\n");
  }
  installManagedCli(paths, { version: "0.1.0", packageRoot });
  const lib = join(paths.home, "lib", "0.1.0");
  assert.ok(existsSync(join(lib, "node_modules", "embedded-postgres", "package.json")));
  assert.ok(existsSync(join(lib, "node_modules", platformPackage, "package.json")));
  assert.ok(!existsSync(join(packageRoot, "node_modules")), "nothing was written into the npx cache");
});
