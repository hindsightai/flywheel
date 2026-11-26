import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { mediaPaths } from "../../../apps/server/src/runtime/media-env";
import { tempHome, type Exec, type ExecResult } from "./helpers";
import { defaultConfig, writeConfig } from "../src/config";
import { instancePaths, type InstancePaths } from "../src/home";
import { copyToolkit, downloadVerified, ensureMedia, findMedia, mediaDownloads, PYTHON_PACKAGES, toolkitSource, type MediaDownload } from "../src/media-install";

const { home, cleanup } = tempHome();
after(cleanup);

const FAMILIES = "Inter\nLiberation Sans\nDejaVu Sans\nNoto Sans\nNoto Color Emoji\n";

function setup(id: string): InstancePaths {
  const paths = instancePaths(home, id);
  writeConfig(paths, defaultConfig(id));
  return paths;
}

const touch = (path: string, body = "x") => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
};

/** A directory of programs that do nothing, to stand on PATH. */
function programs(id: string, names: string[]): string {
  const dir = join(home, `bin-${id}`);
  for (const name of names) {
    touch(join(dir, name), "#!/bin/sh\n");
    chmodSync(join(dir, name), 0o755);
  }
  return dir;
}

/** Every part of the media folder, as an install leaves it. */
function installed(paths: InstancePaths): void {
  const media = mediaPaths(paths.root);
  touch(media.python);
  touch(join(media.nodeModules, "playwright", "package.json"), JSON.stringify({ version: "1.62.1" }));
  touch(join(media.nodeModules, "playwright", "cli.js"));
  touch(join(media.browsers, "chromium_headless_shell-1200", "chrome-headless-shell-linux64", "chrome-headless-shell"));
  const downloads = mediaDownloads(media);
  for (const file of [...downloads.asr, ...downloads.voice, ...downloads.soundfont]) touch(file.path);
  touch(join(media.bin, "hos-say"));
  touch(join(media.bin, "hos-transcribe"));
}

/** Answers each process by the start of its command line. Anything else is a missing program. */
function scripted(table: Record<string, Partial<ExecResult>>) {
  const calls: string[] = [];
  const exec: Exec = async (file, args) => {
    const key = [file, ...args].join(" ");
    calls.push(key);
    const match = Object.entries(table).find(([k]) => key.startsWith(k));
    if (!match) return { code: 127, stdout: "", stderr: `${file}: not found` };
    return { code: 0, stdout: "", stderr: "", ...match[1] };
  };
  return { exec, calls };
}

const lines = () => {
  const out: string[] = [];
  return { out, say: (l: string) => out.push(stripVTControlCharacters(l)) };
};

test("with every part there, the install names the media folder and changes nothing", async () => {
  const paths = setup("all-there");
  installed(paths);
  const media = mediaPaths(paths.root);
  const path = programs("all-there", ["ps", "xz", "ffmpeg", "ffprobe", "rsvg-convert", "git", "fc-list"]);
  const { exec, calls } = scripted({ "apt-get --version": {}, [`${join(path, "ffmpeg")} -version`]: { stdout: "ffmpeg version 7.1.5-0+deb13u1 Copyright" }, "fc-list : family": { stdout: FAMILIES }, [media.python]: {}, ldd: { stdout: "\tlibc.so.6 => /lib/libc.so.6\n" } });
  const { out, say } = lines();
  const downloads: MediaDownload[] = [];
  const result = await ensureMedia(paths, { toolkit: null, exec, say, env: { PATH: path }, platform: "linux", root: true, download: async (d) => void downloads.push(d) });
  assert.deepEqual(result, { outcome: "found", missing: [] });
  assert.deepEqual(out, [`Agents have the media tools in ${media.root}. Nothing to install.`]);
  assert.deepEqual(downloads, []);
  assert.ok(!calls.some((c) => c.includes("install")), calls.join("\n"));
});

test("findMedia gives one line for each missing part, with the command that installs it", async () => {
  const paths = setup("find");
  const path = programs("find", ["git"]);
  const { exec } = scripted({ "apt-get --version": {} });
  const items = await findMedia(paths, { toolkit: null, exec, env: { PATH: path }, platform: "linux", root: false });
  const missing = items.filter((i) => !i.present);
  assert.deepEqual(
    missing.map((i) => [i.key, i.fix]),
    [
      ["base", "sudo apt-get update && sudo apt-get install -y --no-install-recommends procps xz-utils"],
      ["ffmpeg", "sudo apt-get update && sudo apt-get install -y --no-install-recommends ffmpeg"],
      ["rsvg-convert", "sudo apt-get update && sudo apt-get install -y --no-install-recommends librsvg2-bin"],
      ["fonts", "sudo apt-get update && sudo apt-get install -y --no-install-recommends fontconfig fonts-inter fonts-liberation fonts-dejavu-core fonts-noto-core fonts-noto-color-emoji"],
      ["python", "hindsight-os media install"],
      ["playwright", "hindsight-os media install"],
      ["chromium", "hindsight-os media install"],
      ["asr", "hindsight-os media install"],
      ["voice", "hindsight-os media install"],
      ["soundfont", "hindsight-os media install"],
      ["commands", "hindsight-os media install"],
    ],
  );
  assert.ok(items.find((i) => i.key === "git")!.present);

  // On macOS the fonts are not checked, and Homebrew installs the programs.
  const mac = scripted({ "brew --version": {} });
  const onMac = await findMedia(paths, { toolkit: null, exec: mac.exec, env: { PATH: path }, platform: "darwin", root: false });
  assert.equal(onMac.find((i) => i.key === "fonts"), undefined);
  assert.equal(onMac.find((i) => i.key === "ffmpeg")!.fix, "brew install ffmpeg");
});

test("as root on Debian, it installs the packages with apt-get, makes the venv with uv, installs Playwright and Chromium, and downloads the models", async () => {
  const paths = setup("root-debian");
  const media = mediaPaths(paths.root);
  const { exec, calls } = scripted({ "apt-get --version": {}, "env DEBIAN_FRONTEND=noninteractive apt-get": {}, "/opt/uv venv": {}, "/opt/uv pip install": {}, "npm install": {} });
  const { out, say } = lines();
  const downloads: MediaDownload[] = [];
  const result = await ensureMedia(paths, { toolkit: null, exec, say, env: { PATH: "" }, platform: "linux", root: true, uv: async () => "/opt/uv", download: async (d) => void downloads.push(d) });
  assert.equal(result.outcome, "incomplete", "the fake commands install nothing");
  assert.ok(calls.includes("env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends procps xz-utils ffmpeg librsvg2-bin git fontconfig fonts-inter fonts-liberation fonts-dejavu-core fonts-noto-core fonts-noto-color-emoji"), calls.join("\n"));
  assert.ok(!calls.some((c) => c.startsWith("sudo")), "root needs no sudo");
  assert.ok(calls.includes(`/opt/uv venv --python 3.12 ${media.venv}`), calls.join("\n"));
  assert.ok(calls.includes(`/opt/uv pip install --python ${media.python} ${PYTHON_PACKAGES.join(" ")}`), calls.join("\n"));
  assert.ok(calls.includes("npm install --no-audit --no-fund --ignore-scripts playwright@1.62.1"), calls.join("\n"));
  assert.deepEqual(
    downloads.map((d) => d.path.slice(media.root.length + 1)),
    [
      `ffmpeg/ffmpeg-7.0.2-${process.arch === "x64" ? "amd64" : "arm64"}-static.tar.xz`,
      "models/faster-whisper-small.en/config.json",
      "models/faster-whisper-small.en/model.bin",
      "models/faster-whisper-small.en/tokenizer.json",
      "models/faster-whisper-small.en/vocabulary.txt",
      "models/kokoro/kokoro-v1.0.onnx",
      "models/kokoro/voices-v1.0.bin",
      "sfx-library/soundfonts/GeneralUser-GS.sf2",
      "sfx-library/soundfonts/LICENSE.txt",
    ],
  );
  assert.ok(downloads.every((d) => /^[0-9a-f]{64}$/.test(d.sha256)));
  // The commands agents run are written even before the venv works.
  assert.match(readFileSync(join(media.bin, "hos-say"), "utf8"), /exec "\$media\/venv\/bin\/python" -I "\$media\/lib\/hos_say\.py"/);
  assert.ok(existsSync(join(media.lib, "hos_transcribe.py")));
  assert.equal(readlinkSync(join(media.bin, "uv")), "/opt/uv");
  const text = out.join("\n");
  assert.match(text, /Installing ps and xz, ffmpeg and ffprobe, rsvg-convert, git, the fonts with apt-get\./);
  assert.match(text, /Downloading a static ffmpeg 7\./);
  assert.match(text, /Missing: Playwright 1\.62\.1\. Run: hindsight-os media install/);
});

test("not root and no passwordless sudo: it prints the apt-get command, runs no package manager, and still installs what needs no root", async () => {
  const paths = setup("no-root");
  const media = mediaPaths(paths.root);
  const path = programs("no-root", ["git"]);
  const { exec, calls } = scripted({ "apt-get --version": {}, "sudo -n true": { code: 1, stderr: "sudo: a password is required" }, "/opt/uv": {}, "npm install": {} });
  const { out, say } = lines();
  const downloads: MediaDownload[] = [];
  const result = await ensureMedia(paths, { toolkit: null, exec, say, env: { PATH: path }, platform: "linux", root: false, interactive: false, uv: async () => "/opt/uv", download: async (d) => void downloads.push(d) });
  assert.equal(result.outcome, "incomplete");
  assert.ok(!calls.some((c) => c.includes("apt-get install")), calls.join("\n"));
  const text = out.join("\n");
  assert.ok(
    text.includes(
      "Installing ps and xz, ffmpeg and ffprobe, rsvg-convert, the fonts needs root, and sudo asks for a password that only a person can type. Run this command, then hindsight-os media install: sudo apt-get update && sudo apt-get install -y --no-install-recommends procps xz-utils ffmpeg librsvg2-bin fontconfig fonts-inter fonts-liberation fonts-dejavu-core fonts-noto-core fonts-noto-color-emoji",
    ),
    text,
  );
  assert.ok(text.includes("Missing: ffmpeg and ffprobe. Run: sudo apt-get update && sudo apt-get install -y --no-install-recommends ffmpeg"), text);
  assert.ok(calls.includes(`/opt/uv venv --python 3.12 ${media.venv}`), "the venv needs no root");
  assert.equal(downloads.length, 9, "the static ffmpeg and the models need no root");
});

test("with dnf, the Fedora packages are installed", async () => {
  const paths = setup("dnf");
  const { exec, calls } = scripted({ "dnf --version": {}, "dnf install": {} });
  await ensureMedia(paths, { toolkit: null, exec, say: () => {}, env: { PATH: "" }, platform: "linux", root: true, uv: async () => "/opt/uv", download: async () => {} });
  assert.ok(calls.includes("dnf install -y procps-ng xz ffmpeg-free librsvg2-tools git fontconfig rsms-inter-fonts liberation-sans-fonts dejavu-sans-fonts google-noto-sans-fonts google-noto-color-emoji-fonts"), calls.join("\n"));
});

test("a download that fails says which part, and the install goes on and does not throw", async () => {
  const paths = setup("download-fails");
  const { exec } = scripted({ "apt-get --version": {}, "env DEBIAN_FRONTEND": {} });
  const { out, say } = lines();
  const result = await ensureMedia(paths, { toolkit: null,
    exec,
    say,
    env: { PATH: "" },
    platform: "linux",
    root: true,
    uv: async () => "/opt/uv",
    download: async (d) => {
      if (d.path.endsWith("model.bin")) throw new Error("getaddrinfo ENOTFOUND huggingface.co");
    },
  });
  assert.equal(result.outcome, "incomplete");
  const text = out.join("\n");
  assert.match(text, /Could not download the Whisper small\.en model: getaddrinfo ENOTFOUND huggingface\.co\./);
  assert.match(text, /Downloading the Kokoro voice\./);
});

test("downloadVerified keeps a file only when its SHA-256 matches", async () => {
  const body = Buffer.from("the model");
  const server = createServer((_req, res) => res.end(body));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as { port: number };
    const url = `http://127.0.0.1:${port}/model.bin`;
    const good = join(home, "dl", "good.bin");
    await downloadVerified({ url, path: good, sha256: createHash("sha256").update(body).digest("hex") });
    assert.equal(readFileSync(good, "utf8"), "the model");
    const bad = join(home, "dl", "bad.bin");
    await assert.rejects(downloadVerified({ url, path: bad, sha256: "0".repeat(64) }), /has SHA-256 [0-9a-f]{64}, and 0{64} was expected/);
    assert.ok(!existsSync(bad) && !existsSync(`${bad}.part`));
  } finally {
    server.close();
  }
});

test("an ffmpeg older than 7 is reported, and the install puts a static ffmpeg 7 in the media bin with no root", async () => {
  const paths = setup("old-ffmpeg");
  const media = mediaPaths(paths.root);
  const path = programs("old-ffmpeg", ["ffmpeg", "ffprobe"]);
  const { exec, calls } = scripted({ "apt-get --version": {}, [`${join(path, "ffmpeg")} -version`]: { stdout: "ffmpeg version 5.1.9-0+deb12u1 Copyright" }, "sudo -n true": { code: 1 }, tar: {} });
  const items = await findMedia(paths, { toolkit: null, exec, env: { PATH: path }, platform: "linux", root: false });
  assert.deepEqual(items.find((i) => i.key === "ffmpeg"), { key: "ffmpeg", label: "ffmpeg 7 or later (this machine has ffmpeg 5)", present: false, fix: "hindsight-os media install" });

  const downloads: MediaDownload[] = [];
  const { out, say } = lines();
  await ensureMedia(paths, { toolkit: null, exec, say, env: { PATH: path }, platform: "linux", root: false, uv: async () => "/opt/uv", download: async (d) => void downloads.push(d) });
  const build = process.arch === "x64" ? "amd64" : "arm64";
  const archive = join(media.root, "ffmpeg", `ffmpeg-7.0.2-${build}-static.tar.xz`);
  assert.ok(downloads.some((d) => d.path === archive && d.url === `https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-${build}-static.tar.xz`), JSON.stringify(downloads));
  assert.ok(calls.includes(`tar -xJf ${archive} -C ${join(media.root, "ffmpeg")}`), calls.join("\n"));
  const text = out.join("\n");
  assert.match(text, /This machine has ffmpeg 5, and the video engine needs 7 or later\. Downloading a static ffmpeg 7\./);
  assert.ok(!text.includes("--no-install-recommends procps xz-utils ffmpeg "), "an old ffmpeg is no package to install");
});

test("the toolkit is copied into the media folder with its links and its commit, and without what a build made", async () => {
  const source = join(home, "toolkit-src");
  touch(join(source, "video-engine", "build.sh"), "#!/bin/sh\n");
  touch(join(source, "qc", "qc.py"));
  mkdirSync(join(source, "bin"), { recursive: true });
  symlinkSync("../qc/qc.py", join(source, "bin", "qc"));
  touch(join(source, "video-engine", "examples", "hello", "build", "timeline.json"));
  touch(join(source, "video-engine", "examples", "hello", "out", "hello.mp4"));
  touch(join(source, "video-engine", "node_modules", "playwright", "package.json"));
  touch(join(source, "qc", "__pycache__", "qc.cpython-312.pyc"));
  // The npm package holds no links, so the build lists them.
  touch(join(source, "SYMLINKS.json"), JSON.stringify([{ path: "bin/export", target: "../export/export.py" }]));
  const tools = join(home, "toolkit-dst", "tools");
  assert.equal(copyToolkit(source, "279a2f08abc", tools), true);
  assert.equal(readFileSync(join(tools, "COMMIT"), "utf8"), "279a2f08abc\n");
  assert.ok(lstatSync(join(tools, "bin", "qc")).isSymbolicLink());
  assert.equal(readlinkSync(join(tools, "bin", "qc")), "../qc/qc.py");
  assert.equal(readlinkSync(join(tools, "bin", "export")), "../export/export.py");
  for (const skipped of ["video-engine/examples/hello/build", "video-engine/examples/hello/out", "video-engine/node_modules", "qc/__pycache__"]) assert.ok(!existsSync(join(tools, skipped)), skipped);
  assert.equal(copyToolkit(source, "279a2f08abc", tools), false, "the same commit is not copied again");
  assert.equal(copyToolkit(source, "4d1e00000000", tools), true);

  // The CLI in this repository carries packages/media-toolkit.
  assert.match(toolkitSource() ?? "", /packages\/media-toolkit$/);
});
