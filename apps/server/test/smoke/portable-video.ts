// Run using tsx from apps/server. Arguments are an empty scratch directory, installed CLI binary,
// and a disposable instance made with the previous CLI's explicit media install.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, stat, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { createTestDatabase } from "@hindsight-os/db/testing";
import { readPackage } from "@hindsight-os/skills-catalog";
import { localTarget, environmentDirectory } from "../../src/services/package-local-target";
import { mediaEnv } from "../../src/runtime/media-env";

const run = promisify(execFile);
const [folder, cliArg, legacyArg] = process.argv.slice(2);
if (!folder || !cliArg || !legacyArg) throw new Error("Pass scratch-dir packed-cli disposable-legacy-instance");
if (!process.env.HOS_DATABASE_URL) throw new Error("Set HOS_DATABASE_URL to a disposable test PostgreSQL server");
const packedCli = resolve(cliArg);
const legacy = resolve(legacyArg);
await stat(join(legacy, "media", "tools", "COMMIT"));
const scratch = await mkdtemp(join(resolve(folder), "video-comparison-"));
const entry = resolve(dirname(packedCli), "../@vectorize-io/hindsight-os/dist/entries/hindsight/run-a-youtube-channel");
const release = await readPackage(entry, 1);
const db = await createTestDatabase({ suffix: "video_" + process.pid, fresh: true });
try {
  const results = [];
  for (const [label, instance] of [
    ["fresh", join(scratch, "fresh-home", "verify")],
    ["adopted", legacy],
  ] as const) {
    const homeBin = join(dirname(instance), "bin");
    await mkdir(homeBin, { recursive: true });
    await symlink(packedCli, join(homeBin, "hindsight-os")).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "EEXIST") throw e;
    });
    const target = localTarget(instance, release, db.db);
    const envLock = release.lock.artifacts["production-environment"]!.variants[0]!;
    const prepared: string[] = [];
    for (const [id, art] of Object.entries(release.lock.artifacts)) {
      if (art.operation !== "download") continue;
      const variant = art.variants[0]!;
      if (!(await target.probe("download", variant)).ok) await target.download(variant);
      assert((await target.probe("download", variant)).ok);
      prepared.push(id);
    }
    if (!(await target.probe("environment", envLock)).ok) await target.installIsolated(envLock);
    assert((await target.probe("environment", envLock)).ok);
    const root = environmentDirectory(instance, envLock.sha256);
    // The fixture explicitly selects Kokoro. Only the PATH, home, temporary directory and verified
    // media environment reach the renderer. No provider credential is inherited.
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: scratch,
      TMPDIR: scratch,
      ...mediaEnv(root, process.env.PATH),
      OMP_NUM_THREADS: "2",
    };
    const engine = env.VIDEO_ENGINE!;
    const project = join(scratch, label);
    await cp(join(engine, "examples", "hello"), project, { recursive: true, dereference: true });
    const script = join(project, "script.py");
    await writeFile(script, (await readFile(script, "utf8")) + "\nNARRATION = {'engine': 'local', 'voice': 'af_heart'}\n");
    console.error("Rendering " + label);
    const render = await run(join(engine, "build.sh"), [project, "--aspect", "9:16", "--workers", "2"], {
      env,
      timeout: 15 * 60_000,
      maxBuffer: 8 * 1024 * 1024,
    });
    await writeFile(join(scratch, label + ".log"), render.stdout + render.stderr);
    const out = join(project, "out");
    const files = await readdir(out);
    const video = join(out, files.find((f) => f.endsWith(".mp4"))!);
    const srt = await readFile(video.replace(/\.mp4$/, ".srt"), "utf8");
    assert(srt.includes(" --> "));
    const inspection = JSON.parse(
      (
        await run(
          "ffprobe",
          ["-v", "error", "-show_entries", "format=duration:stream=codec_name,codec_type,width,height", "-of", "json", video],
          { env },
        )
      ).stdout,
    );
    assert(inspection.streams.some((s: { codec_type: string }) => s.codec_type === "audio"));
    assert(inspection.streams.some((s: { codec_type: string }) => s.codec_type === "video"));
    assert(Number(inspection.format.duration) > 1);
    const retrieved = join(scratch, label + "-retrieved.mp4");
    await cp(video, retrieved);
    const bytes = await readFile(retrieved);
    assert(bytes.equals(await readFile(video)));
    results.push({
      install: label,
      packageDigest: release.digest,
      target: basename(instance),
      environmentDigest: envLock.sha256,
      prepared,
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      captions: createHash("sha256").update(srt).digest("hex"),
      inspection,
    });
  }
  assert.deepEqual(results[0]!.inspection, results[1]!.inspection);
  assert.equal(results[0]!.captions, results[1]!.captions);
  const receipt = { results };
  await writeFile(join(scratch, "receipt.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.log(JSON.stringify({ directory: scratch, ...receipt }));
} finally {
  await db.close();
}
