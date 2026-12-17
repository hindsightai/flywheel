import { after, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeExec, tempHome } from "./helpers";
import { defaultConfig, writeConfig, type ManagedConfig, type ManagedHindsight } from "../src/config";
import { instancePaths, type InstancePaths } from "../src/home";
import { assertBackupSpace, listBackups, memoryDataDir, pruneBackups, restoreBackup, takeBackup } from "../src/instance-backup";

const { home, cleanup } = tempHome();
after(cleanup);

const plenty = () => 1e12;
let clock = Date.parse("2026-11-12T10:04:00.000Z");
const now = () => new Date((clock += 1000));

/** An instance with a control-plane data directory, a pg0 data directory, and a config.json. */
function instance(id: string, runner?: ManagedHindsight["runner"]): { paths: InstancePaths; config: ManagedConfig; userHome: string } {
  const userHome = join(home, `user-${id}`);
  const paths = instancePaths(join(userHome, ".flywheel"), id);
  const base = defaultConfig(id);
  const config: ManagedConfig = { ...base, hindsight: { ...base.hindsight, ...(runner ? { runner } : {}) } };
  writeConfig(paths, config);
  mkdirSync(paths.postgres, { recursive: true, mode: 0o700 });
  writeFileSync(join(paths.postgres, "PG_VERSION"), "18\n");
  const memory = memoryDataDir(config, userHome);
  mkdirSync(join(memory, "data"), { recursive: true, mode: 0o700 });
  writeFileSync(join(memory, "data", "PG_VERSION"), "18\n");
  writeFileSync(join(memory, "instance.json"), "{}\n");
  return { paths, config, userHome };
}

test("pg0 keeps the memory service's data under ~/.pg0/instances/<name>", () => {
  assert.equal(memoryDataDir(defaultConfig("default"), "/home/me"), "/home/me/.pg0/instances/flywheel-default");
});

test("takeBackup copies both data directories and config.json, with a manifest that names the version and the time", async () => {
  const { paths, config, userHome } = instance("both");
  const backup = await takeBackup(paths, config, "0.2.1", { userHome, freeBytes: plenty, now });
  assert.equal(backup.version, "0.2.1");
  assert.equal(backup.dir, join(paths.root, "upgrade-backups", `0.2.1-${backup.takenAt.slice(0, 19).replaceAll(":", "-")}`));
  assert.equal(readFileSync(join(backup.dir, "control", "PG_VERSION"), "utf8"), "18\n");
  assert.equal(readFileSync(join(backup.dir, "memory", "data", "PG_VERSION"), "utf8"), "18\n");
  assert.ok(existsSync(join(backup.dir, "memory", "instance.json")));
  assert.deepEqual(JSON.parse(readFileSync(join(backup.dir, "config.json"), "utf8")).instanceId, "both");
  const manifest = JSON.parse(readFileSync(join(backup.dir, "manifest.json"), "utf8"));
  assert.equal(manifest.version, "0.2.1");
  assert.equal(manifest.takenAt, backup.takenAt);
  // Postgres refuses a data directory that others can read.
  assert.equal(statSync(join(backup.dir, "control")).mode & 0o777, 0o700);
});

test("for the docker runner, takeBackup copies the volume through a container", async () => {
  const { paths, config, userHome } = instance("docker", "docker");
  const volume = "flywheel-docker-memory";
  const calls: string[] = [];
  const exec = fakeExec({
    [`docker run --rm -v ${volume}:/from busybox find /from -name postmaster.pid`]: { stdout: "" },
    [`docker run --rm -v ${volume}:/from busybox du -sk /from`]: { stdout: "2048\t/from\n" },
  });
  const recording: typeof exec = Object.assign(async (file: string, args: readonly string[], options?: Parameters<typeof exec>[2]) => {
    const key = [file, ...args].join(" ");
    calls.push(key);
    if (/^docker run --rm -v \S+:\/from -v \S+:\/to busybox cp -a \/from\/\. \/to\/$/.test(key)) return { code: 0, stdout: "", stderr: "" };
    return exec(file, args, options);
  }, { calls: exec.calls });
  const backup = await takeBackup(paths, config, "0.2.1", { userHome, freeBytes: plenty, now, exec: recording });
  const copy = calls.find((c) => c.includes("busybox cp -a"));
  assert.equal(copy, `docker run --rm -v ${volume}:/from -v ${backup.dir}.partial/memory:/to busybox cp -a /from/. /to/`);
  assert.ok(existsSync(join(backup.dir, "control", "PG_VERSION")));
  assert.ok(!existsSync(join(backup.dir, "memory", "data")), "nothing is read from ~/.pg0 for a container");
});

test("takeBackup refuses when the disk has less than twice the data free, and names both sizes", async () => {
  const { paths, config, userHome } = instance("full");
  await assert.rejects(assertBackupSpace(paths, config, { userHome, freeBytes: () => 10 }), /needs .*free.*has 10 B free/s);
  await assert.rejects(takeBackup(paths, config, "0.2.1", { userHome, freeBytes: () => 10, now }), /has 10 B free/);
  assert.deepEqual(listBackups(paths), []);
});

test("a crash during the copy leaves only a .partial directory, which no list counts as a backup", async () => {
  const { paths, config, userHome } = instance("crash");
  const targets: string[] = [];
  const copy = (from: string, to: string) => {
    targets.push(to);
    if (to.endsWith("memory")) throw new Error("disk went away");
    cpSync(from, to, { recursive: true });
  };
  await assert.rejects(takeBackup(paths, config, "0.2.1", { userHome, freeBytes: plenty, now, copy }), /disk went away/);
  assert.ok(targets.every((t) => t.includes(".partial")), "every copy goes to the .partial name");
  assert.deepEqual(listBackups(paths), []);
  assert.ok(readdirSync(join(paths.root, "upgrade-backups")).every((name) => name.endsWith(".partial")));
});

test("takeBackup refuses while either database still runs", async () => {
  const control = instance("pid-control");
  writeFileSync(join(control.paths.postgres, "postmaster.pid"), "123\n");
  await assert.rejects(takeBackup(control.paths, control.config, "0.2.1", { userHome: control.userHome, freeBytes: plenty, now }), new RegExp(`${control.paths.postgres}/postmaster\\.pid`));

  const memory = instance("pid-memory");
  writeFileSync(join(memoryDataDir(memory.config, memory.userHome), "data", "postmaster.pid"), "123\n");
  await assert.rejects(takeBackup(memory.paths, memory.config, "0.2.1", { userHome: memory.userHome, freeBytes: plenty, now }), /postmaster\.pid/);
  assert.deepEqual(listBackups(memory.paths), []);
});

test("restoreBackup puts each directory and config.json back", async () => {
  const { paths, config, userHome } = instance("restore");
  const backup = await takeBackup(paths, config, "0.2.1", { userHome, freeBytes: plenty, now });
  writeFileSync(join(paths.postgres, "PG_VERSION"), "19\n");
  writeFileSync(join(memoryDataDir(config, userHome), "data", "PG_VERSION"), "19\n");
  writeConfig(paths, { ...config, release: { channel: "next" } });
  await restoreBackup(paths, config, backup, { userHome });
  assert.equal(readFileSync(join(paths.postgres, "PG_VERSION"), "utf8"), "18\n");
  assert.equal(readFileSync(join(memoryDataDir(config, userHome), "data", "PG_VERSION"), "utf8"), "18\n");
  assert.equal(JSON.parse(readFileSync(paths.config, "utf8")).release, undefined);
  assert.ok(!existsSync(`${paths.postgres}.before-restore`), "the data it replaced is deleted after the restore succeeds");
});

test("a restore that fails partway leaves the current data in place", async () => {
  const { paths, config, userHome } = instance("restore-fails");
  const backup = await takeBackup(paths, config, "0.2.1", { userHome, freeBytes: plenty, now });
  writeFileSync(join(paths.postgres, "PG_VERSION"), "19\n");
  writeFileSync(join(memoryDataDir(config, userHome), "data", "PG_VERSION"), "19\n");
  const copy = (from: string, to: string) => {
    if (from.endsWith("memory")) throw new Error("disk went away");
    cpSync(from, to, { recursive: true });
  };
  await assert.rejects(restoreBackup(paths, config, backup, { userHome, copy }), /disk went away/);
  assert.equal(readFileSync(join(paths.postgres, "PG_VERSION"), "utf8"), "19\n");
  assert.equal(readFileSync(join(memoryDataDir(config, userHome), "data", "PG_VERSION"), "utf8"), "19\n");
  assert.ok(!existsSync(`${paths.postgres}.before-restore`));
});

test("listBackups returns the newest first, and pruneBackups keeps the 3 newest", async () => {
  const { paths, config, userHome } = instance("prune");
  for (const version of ["0.1.0", "0.2.0", "0.3.0", "0.4.0"]) await takeBackup(paths, config, version, { userHome, freeBytes: plenty, now });
  assert.deepEqual(listBackups(paths).map((b) => b.version), ["0.4.0", "0.3.0", "0.2.0", "0.1.0"]);
  const removed = await pruneBackups(paths, 3);
  assert.equal(removed.length, 1);
  assert.deepEqual(listBackups(paths).map((b) => b.version), ["0.4.0", "0.3.0", "0.2.0"]);
});

test("two backups in the same second keep both: the second name gets a counter", async () => {
  const { paths, config, userHome } = instance("same-second");
  const fixed = () => new Date("2026-11-12T10:04:00.000Z");
  const first = await takeBackup(paths, config, "0.2.1", { userHome, freeBytes: plenty, now: fixed });
  const second = await takeBackup(paths, config, "0.2.1", { userHome, freeBytes: plenty, now: fixed });
  assert.notEqual(first.dir, second.dir);
  assert.equal(second.dir, `${first.dir}-2`);
  assert.ok(existsSync(join(first.dir, "manifest.json")));
  assert.equal(listBackups(paths).length, 2);
});

test("a restore refuses when only the copy set aside is left, and never deletes it", async () => {
  const { paths, config, userHome } = instance("only-aside");
  const backup = await takeBackup(paths, config, "0.2.1", { userHome, freeBytes: plenty, now });
  // A restore that crashed after the move left the live data only in the aside copy.
  renameSync(paths.postgres, `${paths.postgres}.before-restore`);
  await assert.rejects(restoreBackup(paths, config, backup, { userHome }), new RegExp(`${paths.postgres}\\.before-restore`));
  assert.ok(existsSync(join(`${paths.postgres}.before-restore`, "PG_VERSION")));
});

test("a revert that fails does not stop the other reverts, and the error names each failure", async () => {
  const { paths, config, userHome } = instance("revert-fails");
  const backup = await takeBackup(paths, config, "0.2.1", { userHome, freeBytes: plenty, now });
  writeFileSync(join(memoryDataDir(config, userHome), "data", "PG_VERSION"), "19\n");
  const copy = (from: string, to: string) => {
    if (from.endsWith("memory")) throw new Error("disk went away");
    cpSync(from, to, { recursive: true });
  };
  const remove = (dir: string) => {
    if (dir === paths.postgres) throw new Error("permission denied");
    rmSync(dir, { recursive: true, force: true });
  };
  await assert.rejects(restoreBackup(paths, config, backup, { userHome, copy, remove }), (err: Error) => /disk went away/.test(err.message) && /permission denied/.test(err.message) && err.message.includes(`${paths.postgres}.before-restore`));
  // The memory part was reverted although the control part failed.
  assert.equal(readFileSync(join(memoryDataDir(config, userHome), "data", "PG_VERSION"), "utf8"), "19\n");
});

test("a copy set aside that cannot be deleted is a warning that names it, and the restore succeeds", async () => {
  const { paths, config, userHome } = instance("drop-fails");
  const backup = await takeBackup(paths, config, "0.2.1", { userHome, freeBytes: plenty, now });
  const warnings: string[] = [];
  const remove = (dir: string) => {
    if (dir.endsWith(".before-restore")) throw new Error("permission denied");
    rmSync(dir, { recursive: true, force: true });
  };
  await restoreBackup(paths, config, backup, { userHome, remove, warn: (l) => warnings.push(l), exec: fakeExec({}) });
  assert.equal(readFileSync(join(paths.postgres, "PG_VERSION"), "utf8"), "18\n");
  assert.ok(warnings.some((w) => w.includes(`${paths.postgres}.before-restore`)), warnings.join("\n"));
});

test("pruneBackups deletes a copy it cannot remove through a container, and warns when that fails too", async () => {
  const { paths, config, userHome } = instance("prune-root");
  for (const version of ["0.1.0", "0.2.0"]) await takeBackup(paths, config, version, { userHome, freeBytes: plenty, now });
  const old = listBackups(paths)[1]!;
  const remove = (dir: string) => {
    if (dir === old.dir) throw new Error("permission denied");
    rmSync(dir, { recursive: true, force: true });
  };
  const rm = `docker run --rm -v ${join(old.dir, "..")}:/parent busybox rm -rf /parent/${old.dir.split("/").at(-1)}`;
  const exec = fakeExec({ [rm]: {} });
  assert.deepEqual(await pruneBackups(paths, 1, { remove, exec }), [old.dir]);
  assert.ok(exec.calls.includes(rm), exec.calls.join("\n"));

  for (const version of ["0.3.0", "0.4.0"]) await takeBackup(paths, config, version, { userHome, freeBytes: plenty, now });
  const stuck = listBackups(paths).at(-1)!;
  const warnings: string[] = [];
  await pruneBackups(paths, 1, { remove: (dir) => { if (dir === stuck.dir) throw new Error("permission denied"); rmSync(dir, { recursive: true, force: true }); }, exec: fakeExec({}), warn: (l) => warnings.push(l) });
  assert.ok(warnings.some((w) => w.includes(stuck.dir)));
});

test("rollback restores private credentials and the attachment trees for every organization", async () => {
  const { paths, config, userHome } = instance("asset-restore");
  const assets = join(paths.root, "assets");
  for (const org of ["catalog-team", "custom-team"]) {
    mkdirSync(join(assets, org), { recursive: true });
    writeFileSync(join(assets, org, "asset"), Buffer.from([0, 10, 255]));
  }
  writeFileSync(paths.secretsKey, "original key", { mode: 0o644 });
  writeFileSync(paths.envFile, "TOKEN=original\n", { mode: 0o644 });
  const backup = await takeBackup(paths, config, "0.2.1", { userHome, freeBytes: plenty, now });
  for (const name of ["secrets.key", ".env"]) assert.equal(statSync(join(backup.dir, name)).mode & 0o777, 0o600);
  writeFileSync(paths.secretsKey, "changed key");
  rmSync(paths.envFile);
  rmSync(assets, { recursive: true });
  mkdirSync(assets);
  writeFileSync(join(assets, "new"), "new");
  await restoreBackup(paths, config, backup, { userHome });
  assert.equal(readFileSync(paths.secretsKey, "utf8"), "original key");
  assert.equal(readFileSync(paths.envFile, "utf8"), "TOKEN=original\n");
  assert.equal(statSync(paths.secretsKey).mode & 0o777, 0o600);
  assert.equal(statSync(paths.envFile).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(assets).sort(), ["catalog-team", "custom-team"]);
  for (const org of readdirSync(assets)) assert.deepEqual(readFileSync(join(assets, org, "asset")), Buffer.from([0, 10, 255]));
});

test("new backups restore an absent .env while legacy backups preserve it", async () => {
  const { paths, config, userHome } = instance("missing-env");
  const backup = await takeBackup(paths, config, "0.2.1", { userHome, freeBytes: plenty, now });
  writeFileSync(paths.envFile, "TOKEN=new");
  await restoreBackup(paths, config, backup, { userHome });
  assert.equal(existsSync(paths.envFile), false);
  writeFileSync(join(backup.dir, "manifest.json"), JSON.stringify({ version: backup.version, takenAt: backup.takenAt }));
  writeFileSync(paths.envFile, "TOKEN=kept");
  await restoreBackup(paths, config, backup, { userHome });
  assert.equal(readFileSync(paths.envFile, "utf8"), "TOKEN=kept");
});

test("backup space preflight includes attachment bytes", async () => {
  const { paths, config, userHome } = instance("asset-space");
  mkdirSync(join(paths.root, "assets"));
  writeFileSync(join(paths.root, "assets", "asset"), Buffer.alloc(100_000));
  await assert.rejects(assertBackupSpace(paths, config, { userHome, freeBytes: () => 190_000 }), /free disk space/);
});

test("a missing attachment snapshot aborts restore before it changes live files", async () => {
  const { paths, config, userHome } = instance("missing-assets");
  mkdirSync(join(paths.root, "assets"));
  const backup = await takeBackup(paths, config, "0.2.1", { userHome, freeBytes: plenty, now });
  rmSync(join(backup.dir, "assets"), { recursive: true });
  writeFileSync(paths.secretsKey, "live");
  await assert.rejects(restoreBackup(paths, config, backup, { userHome }), /manifest.*assets/);
  assert.equal(readFileSync(paths.secretsKey, "utf8"), "live");
});

test("the CLI identifies shared asset storage for a separate backup and preserves its contents on rollback", async () => {
  const { paths, config, userHome } = instance("shared-assets");
  const shared = join(userHome, "shared");
  mkdirSync(shared);
  writeFileSync(paths.envFile, `FLYWHEEL_SHARED_ASSET_DIR=${shared}\n`);
  const warnings: string[] = [];
  const backup = await takeBackup(paths, config, "0.2.1", { userHome, freeBytes: plenty, now, warn: (line) => warnings.push(line) });
  assert.ok(warnings.some(line => line.includes("Shared attachment storage")));
  writeFileSync(join(shared, "another-instance"), "live");
  await restoreBackup(paths, config, backup, { userHome });
  assert.equal(readFileSync(join(shared, "another-instance"), "utf8"), "live");
});

test("rollback leaves the asset directory alone when it is also the shared provider", async () => {
  const { paths, config, userHome } = instance("shared-local");
  const assets = join(paths.root, "assets");
  mkdirSync(assets);
  writeFileSync(paths.envFile, `FLYWHEEL_SHARED_ASSET_DIR=${assets}\n`);
  const backup = await takeBackup(paths, config, "0.2.1", { userHome, freeBytes: plenty, now, warn: () => {} });
  writeFileSync(join(assets, "another-instance"), "live");
  await restoreBackup(paths, config, backup, { userHome });
  assert.equal(readFileSync(join(assets, "another-instance"), "utf8"), "live");
});

test("a formerly local asset snapshot cannot replace a new shared mount", async () => {
  const { paths, config, userHome } = instance("new-shared");
  const assets = join(paths.root, "assets");
  mkdirSync(assets);
  const backup = await takeBackup(paths, config, "0.2.1", { userHome, freeBytes: plenty, now });
  writeFileSync(paths.envFile, `FLYWHEEL_SHARED_ASSET_DIR=${assets}\n`);
  writeFileSync(join(assets, "another-instance"), "live");
  await assert.rejects(restoreBackup(paths, config, backup, { userHome }), /overlaps shared storage/);
  assert.equal(readFileSync(join(assets, "another-instance"), "utf8"), "live");
});
