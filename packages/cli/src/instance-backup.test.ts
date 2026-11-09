import { after, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeExec, tempHome } from "../test/helpers";
import { defaultConfig, writeConfig, type InstanceConfig } from "./config";
import { instancePaths, type InstancePaths } from "./home";
import { assertBackupSpace, listBackups, memoryDataDir, pruneBackups, restoreBackup, takeBackup } from "./instance-backup";

const { home, cleanup } = tempHome();
after(cleanup);

const plenty = () => 1e12;
let clock = Date.parse("2026-11-12T10:04:00.000Z");
const now = () => new Date((clock += 1000));

/** An instance with a control-plane data directory, a pg0 data directory, and a config.json. */
function instance(id: string, runner?: InstanceConfig["hindsight"]["runner"]): { paths: InstancePaths; config: InstanceConfig; userHome: string } {
  const userHome = join(home, `user-${id}`);
  const paths = instancePaths(join(userHome, ".hindsight-os"), id);
  const base = defaultConfig(id);
  const config: InstanceConfig = { ...base, hindsight: { ...base.hindsight, ...(runner ? { runner } : {}) } };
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
  assert.equal(memoryDataDir(defaultConfig("default"), "/home/me"), "/home/me/.pg0/instances/hindsight-os-default");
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
  const volume = "hindsight-os-docker-memory";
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
  const removed = pruneBackups(paths, 3);
  assert.equal(removed.length, 1);
  assert.deepEqual(listBackups(paths).map((b) => b.version), ["0.4.0", "0.3.0", "0.2.0"]);
});
