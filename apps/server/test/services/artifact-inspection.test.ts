import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile, readlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterAll, beforeAll, expect, it } from "vitest";
import { inspectDeliverable } from "../../src/services/artifact-inspection";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "inspection-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});
const inspect = (filename: string, candidateType = "video/mp4") =>
  inspectDeliverable({ path: join(dir, filename), filename, candidateType });

it.each([
  ["mp4", "video/mp4"],
  ["pdf", "application/pdf"],
  ["zip", "application/zip"],
  ["png", "image/png"],
  ["json", "application/json"],
])("rejects text disguised as %s", async (ext, type) => {
  await writeFile(join(dir, "fake." + ext), "not a file of this type");
  await expect(inspect("fake." + ext, type)).rejects.toMatchObject({ status: 400 });
});

it.each([
  ["absent", ""],
  ["digital_silence", "anullsrc"],
  ["signal", "sine=frequency=440"],
  ["signal", "aevalsrc=0.01|-0.01"],
])("measures %s for %s", async (audio, source) => {
  const file = audio + ".mp4";
  execFileSync("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=black:s=160x90:d=0.2",
    ...(source ? ["-f", "lavfi", "-i", source, "-shortest"] : []),
    "-c:v",
    "mpeg4",
    join(dir, file),
  ]);
  expect(await inspect(file)).toMatchObject({ version: 1, facts: { kind: "video", width: 160, height: 90, audio } });
});

it("reads actual pages and samples, rejects mislabeled files and truncated streams", async () => {
  const { fileFixture } = await import("../support/media-fixture");
  for (const filename of ["one.pdf", "song.mp3", "cut.mp4"]) await writeFile(join(dir, filename), fileFixture(filename));
  expect((await inspect("one.pdf", "application/pdf")).facts).toEqual({ kind: "pdf", pages: 1 });
  expect((await inspect("song.mp3", "audio/mpeg")).facts).toMatchObject({ kind: "audio", audio: "signal" });
  await expect(inspect("one.pdf", "video/mp4")).rejects.toMatchObject({ status: 400 });
  await writeFile(join(dir, "cut.mp4"), fileFixture("cut.mp4").subarray(0, 96));
  await expect(inspect("cut.mp4")).rejects.toMatchObject({ status: 400 });
});

it("checks zip structure without extracting files", async () => {
  execFileSync("python3", [
    "-c",
    'import zipfile,sys; zipfile.ZipFile(sys.argv[1],"w").writestr("a.txt","proof")',
    join(dir, "ok.zip"),
  ]);
  expect((await inspect("ok.zip", "application/zip")).facts).toEqual({ kind: "archive", entries: 1 });
});

it("treats cancelled inspections as unavailable, not corrupt", async () => {
  await expect(
    inspectDeliverable({
      path: join(dir, "cut.mp4"),
      filename: "cut.mp4",
      candidateType: "video/mp4",
      signal: AbortSignal.abort(),
    }),
  ).rejects.toMatchObject({ status: 503 });
});

it("inspects every audio stream without mixing tracks", async () => {
  const file = "mixed.mp4";
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=s=160x90:d=0.2",
    "-f",
    "lavfi",
    "-i",
    "anullsrc",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440",
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-map",
    "2:a",
    "-shortest",
    "-c:v",
    "mpeg4",
    join(dir, file),
  ]);
  expect((await inspect(file)).facts).toMatchObject({ audio: "signal", audioStreams: 2 });
});

it("rejects a PDF whose page tree points to a missing object", async () => {
  const { fileFixture } = await import("../support/media-fixture");
  await writeFile(join(dir, "broken.pdf"), fileFixture("one.pdf").toString().replace("[3 0 R]", "[9 0 R]"));
  await expect(inspect("broken.pdf", "application/pdf")).rejects.toMatchObject({ status: 400 });
});

it("rejects invalid UTF-8, allows BOMs, and keeps HTML opaque", async () => {
  await writeFile(join(dir, "broken.md"), Buffer.from([0xff]));
  await expect(inspect("broken.md", "text/markdown")).rejects.toMatchObject({ status: 400 });
  await writeFile(join(dir, "ok.html"), "\ufeff<h1>Hi</h1>");
  expect(await inspect("ok.html", "application/octet-stream")).toMatchObject({
    contentType: "application/octet-stream",
    facts: { syntax: "html" },
  });
});

it("permits reading the input but not neighboring files, writes or sockets", async () => {
  const { withInspection } = await import("../../src/services/inspection-process");
  const path = join(dir, "sandbox-input");
  await writeFile(path, "safe");
  await writeFile(join(dir, "neighbor"), "private");
  const net = process.platform === "linux" ? await readlink("/proc/self/ns/net") : "";
  const result = await withInspection(path, undefined, (probe) =>
    probe("python3", [
      "-I",
      "-S",
      "-c",
      `
import os, socket, sys
assert open(sys.argv[1]).read() == 'safe'
ops = [lambda: open(os.path.join(os.path.dirname(sys.argv[1]),'neighbor')), lambda: open(sys.argv[1], 'ab')]
if sys.platform == 'darwin': ops.append(lambda: socket.socket().bind(("127.0.0.1", 0)))
else: assert os.readlink('/proc/self/ns/net') != '${net}'
for op in ops:
 try: op()
 except OSError: continue
 raise AssertionError('unexpected access')
print('ok')`,
    ]),
  );
  expect(result.trim()).toBe("ok");
});

it("does not return a partial observation when a probe exceeds the output cap", async () => {
  const { withInspection } = await import("../../src/services/inspection-process");
  const path = join(dir, "cap-input");
  await writeFile(path, "input");
  await expect(
    withInspection(path, undefined, (probe) => probe("python3", ["-I", "-S", "-c", "print('x'*100000)"])),
  ).rejects.toMatchObject({ status: 503 });
});
