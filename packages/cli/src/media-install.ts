import { createHash } from "node:crypto";
import { accessSync, chmodSync, copyFileSync, constants, cpSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, relative, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import pc from "picocolors";
import { mediaEnv, mediaPaths, type MediaPaths } from "../../../apps/server/src/runtime/media-env";
import { missingLibraries } from "./browser-install";
import { readConfig } from "./config";
import { realExec, type Exec } from "./exec";
import { currentPaths, type InstancePaths } from "./home";
import { FLYWHEEL_SAY, FLYWHEEL_SAY_PY, FLYWHEEL_TRANSCRIBE, FLYWHEEL_TRANSCRIBE_PY } from "./media-scripts";
import { ensureUv } from "./uv";

/**
 * The tools agents use to make videos, on this machine: what the media tools (the video engine, qc, clip, export
 * and the others) need. `ensureMedia` installs what is missing. No step throws. A step that needs root and cannot
 * get it prints the command that does it, and the other steps still run.
 *
 * - System packages: ffmpeg and ffprobe, rsvg-convert, git, and the fonts the engine draws with.
 * - One Python venv, under the instance, with the packages of the engine, qc and the free voice.
 * - Playwright and its Chromium, under the instance, for the scenes the engine draws.
 * - The faster-whisper `small.en` model, the Kokoro voice and the GeneralUser GS SoundFont, each checked by SHA-256.
 * - `flywheel-say` (the free voice) and `flywheel-transcribe` (word times), on the PATH of every run.
 *
 * The server puts all of it in the environment of a run with `mediaEnv`.
 */

export const MEDIA_INSTALL_COMMAND = "flywheel media install";
export const PLAYWRIGHT_VERSION = "1.62.1";
export const PYTHON_VERSION = "3.12";
export const PYTHON_PACKAGES = ["numpy>=2.1", "scipy>=1.14", "pillow==12.3.0", "svgelements==1.9.6", "faster-whisper==1.2.1", "kokoro-onnx==0.6.1", "yt-dlp"] as const;
/** The modules a run imports from the venv. One for each package. */
export const PYTHON_MODULES = ["numpy", "scipy", "PIL", "svgelements", "faster_whisper", "kokoro_onnx", "yt_dlp"] as const;

const WHISPER_REVISION = "d1d751a5f8271d482d14ca55d9e2deeebbae577f";
const WHISPER_BASE = `https://huggingface.co/Systran/faster-whisper-small.en/resolve/${WHISPER_REVISION}`;
const KOKORO_BASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0";
const SOUNDFONT_COMMIT = "97049183643d5fc5a9322a69c5b09efb667c6c3a";
const SOUNDFONT_BASE = `https://raw.githubusercontent.com/mrbumpy409/GeneralUser-GS/${SOUNDFONT_COMMIT}`;

export interface MediaDownload {
  url: string;
  path: string;
  sha256: string;
}

/** The files the install downloads, by part. Each is checked by SHA-256 before it takes its name. */
export function mediaDownloads(media: MediaPaths): Record<"asr" | "voice" | "soundfont", MediaDownload[]> {
  const whisper = (file: string, sha256: string) => ({ url: `${WHISPER_BASE}/${file}`, path: join(media.asrModel, file), sha256 });
  return {
    asr: [
      whisper("config.json", "666a9605530ac1f61fa8177f3702b4dacec9966749e42610839fcc32661d5fae"),
      whisper("model.bin", "62b2a45b05ee59acb4a5341b33ee35e041395d378d418a18acfe4c9e768ee37a"),
      whisper("tokenizer.json", "929c5252409436dce1b38a75d1abbcb5e132d170d8e324e4e04ed915fa2d22df"),
      whisper("vocabulary.txt", "ff77588746d3a2595d32ab5b69ffd7b95ce2441ac57533cb66fc3eb575a115cf"),
    ],
    voice: [
      { url: `${KOKORO_BASE}/kokoro-v1.0.onnx`, path: media.voiceModel, sha256: "7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5" },
      { url: `${KOKORO_BASE}/voices-v1.0.bin`, path: media.voiceVoices, sha256: "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d" },
    ],
    soundfont: [
      { url: `${SOUNDFONT_BASE}/GeneralUser-GS.sf2`, path: media.soundFont, sha256: "9575028c7a1f589f5770fccc8cff2734566af40cd26ed836944e9a5152688cfe" },
      { url: `${SOUNDFONT_BASE}/documentation/LICENSE.txt`, path: join(dirname(media.soundFont), "LICENSE.txt"), sha256: "7b32efefdf95ce38a043799f0659853ddc00fbaa14d8c50f0aca16b9b8b405be" },
    ],
  };
}

/** One system part: the programs that show it is there, and its packages for each package manager. */
export interface SystemPart {
  key: string;
  label: string;
  programs: string[];
  /** Font families that `fc-list` must name. */
  fonts?: string[];
  apt: string[];
  dnf: string[];
  brew: string[];
  /** Checked on Linux only. macOS has its own fonts, ps and xz. */
  linuxOnly?: boolean;
}

export const SYSTEM_PARTS: readonly SystemPart[] = [
  { key: "base", label: "ps and xz", programs: ["ps", "xz"], apt: ["procps", "xz-utils"], dnf: ["procps-ng", "xz"], brew: [], linuxOnly: true },
  { key: "ffmpeg", label: "ffmpeg and ffprobe", programs: ["ffmpeg", "ffprobe"], apt: ["ffmpeg"], dnf: ["ffmpeg-free"], brew: ["ffmpeg"] },
  { key: "rsvg-convert", label: "rsvg-convert", programs: ["rsvg-convert"], apt: ["librsvg2-bin"], dnf: ["librsvg2-tools"], brew: ["librsvg"] },
  { key: "git", label: "git", programs: ["git"], apt: ["git"], dnf: ["git"], brew: ["git"] },
  {
    key: "fonts",
    label: "the fonts",
    programs: ["fc-list"],
    fonts: ["Inter", "Liberation Sans", "DejaVu Sans", "Noto Sans", "Noto Color Emoji"],
    apt: ["fontconfig", "fonts-inter", "fonts-liberation", "fonts-dejavu-core", "fonts-noto-core", "fonts-noto-color-emoji"],
    dnf: ["fontconfig", "rsms-inter-fonts", "liberation-sans-fonts", "dejavu-sans-fonts", "google-noto-sans-fonts", "google-noto-color-emoji-fonts"],
    brew: [],
    linuxOnly: true,
  },
];

export type PackageManager = "apt" | "dnf" | "yum" | "brew";

/**
 * The oldest ffmpeg the video engine works with. ffmpeg 5.1 (Debian 12) refuses the engine's voice filter chain
 * ("Cannot select channel layout"), and 7.0 runs it.
 */
export const FFMPEG_MIN_MAJOR = 7;

/** A static ffmpeg 7.0.2 for Linux, for a system whose own ffmpeg is older. Each is checked by SHA-256. */
export const STATIC_FFMPEG: Record<string, { url: string; sha256: string; folder: string }> = {
  x64: { url: "https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz", sha256: "abda8d77ce8309141f83ab8edf0596834087c52467f6badf376a6a2a4c87cf67", folder: "ffmpeg-7.0.2-amd64-static" },
  arm64: { url: "https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-arm64-static.tar.xz", sha256: "f4149bb2b0784e30e99bdda85471c9b5930d3402014e934a5098b41d0f7201b1", folder: "ffmpeg-7.0.2-arm64-static" },
};

/** The major version that `ffmpeg -version` prints, or null. */
export async function ffmpegMajor(exec: Exec, ffmpeg: string): Promise<number | null> {
  const r = await exec(ffmpeg, ["-version"], { timeoutMs: 30_000 });
  const match = r.code === 0 ? /ffmpeg version n?(\d+)\./.exec(r.stdout) : null;
  return match ? Number(match[1]) : null;
}

/** One thing the media tools need, and the one command that installs it when it is missing. */
export interface MediaItem {
  key: string;
  label: string;
  present: boolean;
  fix: string;
}

export interface MediaProbe {
  exec: Exec;
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  root: boolean;
  /** The media toolkit to copy in. Default: the one this CLI carries (`toolkitSource`). Null: none. */
  toolkit?: string | null | undefined;
}

/** The path of `program` on PATH, or null. */
export function findProgram(program: string, path: string | undefined): string | null {
  for (const dir of (path ?? "").split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, program);
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Not here.
    }
  }
  return null;
}

export async function detectPackageManager(exec: Exec, platform: NodeJS.Platform): Promise<PackageManager | null> {
  if (platform === "darwin") return (await exec("brew", ["--version"])).code === 0 ? "brew" : null;
  if ((await exec("apt-get", ["--version"])).code === 0) return "apt";
  for (const kind of ["dnf", "yum"] as const) if ((await exec(kind, ["--version"])).code === 0) return kind;
  return null;
}

const quote = (arg: string) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `"${arg.replace(/(["\\$`])/g, "\\$1")}"`);

/** The one command a person runs to install these packages. With no package manager, the Debian command. */
export function packageCommand(manager: PackageManager | null, parts: readonly SystemPart[], root: boolean): string {
  const sudo = root ? "" : "sudo ";
  if (manager === "brew") return `brew install ${parts.flatMap((p) => p.brew).join(" ")}`;
  if (manager === "dnf" || manager === "yum") return `${sudo}${manager} install -y ${parts.flatMap((p) => p.dnf).join(" ")}`;
  return `${sudo}apt-get update && ${sudo}apt-get install -y --no-install-recommends ${parts.flatMap((p) => p.apt).join(" ")}`;
}

/** The PATH the media tools see: the media bin, then the server's PATH. */
const searchPath = (media: MediaPaths, env: NodeJS.ProcessEnv) => [media.bin, env.PATH ?? ""].join(delimiter);

/** The Chromium that Playwright downloaded into the media folder, or null. */
export function playwrightChromium(media: MediaPaths, platform: NodeJS.Platform): string | null {
  if (!existsSync(media.browsers)) return null;
  const dirs = readdirSync(media.browsers).filter((d) => d.startsWith("chromium_headless_shell-")).sort();
  for (const dir of dirs.reverse()) {
    const root = join(media.browsers, dir);
    const candidates =
      platform === "darwin"
        ? readdirSync(root).filter((d) => d.startsWith("chrome-headless-shell-mac")).map((d) => join(root, d, "chrome-headless-shell"))
        : readdirSync(root).filter((d) => d.startsWith("chrome-headless-shell-linux") || d === "chrome-linux").flatMap((d) => [join(root, d, "chrome-headless-shell"), join(root, d, "headless_shell")]);
    const found = candidates.find((c) => existsSync(c));
    if (found) return found;
  }
  return null;
}

/** The Playwright that the media folder holds, or null. */
function playwrightVersion(media: MediaPaths): string | null {
  try {
    return (JSON.parse(readFileSync(join(media.nodeModules, "playwright", "package.json"), "utf8")) as { version?: string }).version ?? null;
  } catch {
    return null;
  }
}

const playwrightCli = (media: MediaPaths) => join(media.nodeModules, "playwright", "cli.js");

/** The command that installs the libraries Chromium needs. Playwright knows them for each distribution. */
function chromiumDepsCommand(media: MediaPaths, root: boolean): string {
  return `${root ? "" : "sudo "}${quote(process.execPath)} ${quote(playwrightCli(media))} install-deps chromium`;
}

/**
 * The media toolkit this CLI carries: `dist/media-toolkit` in the published package, `packages/media-toolkit` in a
 * checkout of the repository. Null when there is none.
 */
export function toolkitSource(here: string = dirname(fileURLToPath(import.meta.url))): string | null {
  return [join(here, "media-toolkit"), join(here, "..", "..", "media-toolkit")].find((dir) => existsSync(join(dir, "video-engine", "build.sh"))) ?? null;
}

/** The commit the toolkit came from: its COMMIT file (the build writes one), else git. Null when neither knows. */
export async function toolkitCommit(source: string, exec: Exec): Promise<string | null> {
  const file = join(source, "COMMIT");
  if (existsSync(file)) return readFileSync(file, "utf8").trim() || null;
  const r = await exec("git", ["-C", source, "rev-parse", "HEAD"], { timeoutMs: 30_000 });
  return r.code === 0 ? r.stdout.trim() || null : null;
}

/** What the toolkit copy leaves out: what a build or a test run made. */
const TOOLKIT_SKIP = new Set(["node_modules", "build", "out", "__pycache__"]);

/**
 * The links of the toolkit, as the build records them in SYMLINKS.json: the npm package cannot hold a symbolic
 * link, so the install makes each one again.
 */
export const TOOLKIT_LINKS_FILE = "SYMLINKS.json";

/** Makes every file that starts with `#!` executable. A package can lose the mode bits on its way. */
function markScriptsExecutable(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) markScriptsExecutable(path);
    else if (entry.isFile() && readFileSync(path).subarray(0, 2).toString() === "#!") chmodSync(path, 0o755);
  }
}

/**
 * Copies the toolkit into `<instance>/media/tools` and writes the source commit to its COMMIT file. A copy of the
 * same commit stays as it is. Links stay links.
 */
export function copyToolkit(source: string, commit: string | null, tools: string): boolean {
  if (commit && existsSync(join(tools, "COMMIT")) && readFileSync(join(tools, "COMMIT"), "utf8").trim() === commit) return false;
  const next = `${tools}.next`;
  rmSync(next, { recursive: true, force: true });
  cpSync(source, next, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (path) => !relative(source, path).split(sep).some((part) => TOOLKIT_SKIP.has(part)),
  });
  const manifest = join(next, TOOLKIT_LINKS_FILE);
  if (existsSync(manifest)) {
    for (const entry of JSON.parse(readFileSync(manifest, "utf8")) as { path: string; target: string }[]) {
      const path = join(next, entry.path);
      mkdirSync(dirname(path), { recursive: true });
      rmSync(path, { force: true });
      symlinkSync(entry.target, path);
    }
  }
  writeFileSync(join(next, "COMMIT"), `${commit ?? "unknown"}\n`);
  markScriptsExecutable(next);
  rmSync(tools, { recursive: true, force: true });
  renameSync(next, tools);
  return true;
}

/**
 * What the media tools need, and whether each part is there. `doctor` prints these lines, and `ensureMedia`
 * installs what is missing.
 */
export async function findMedia(paths: InstancePaths, o: MediaProbe): Promise<MediaItem[]> {
  const media = mediaPaths(paths.root);
  const path = searchPath(media, o.env);
  const manager = await detectPackageManager(o.exec, o.platform);
  const items: MediaItem[] = [];
  let families: string | null = null;
  for (const part of SYSTEM_PARTS) {
    if (part.linuxOnly && o.platform !== "linux") continue;
    let present = part.programs.every((program) => findProgram(program, path) !== null);
    let fix = packageCommand(manager, [part], o.root);
    let label = part.label;
    if (present && part.fonts) {
      families ??= (await o.exec("fc-list", [":", "family"], { timeoutMs: 30_000 })).stdout;
      present = part.fonts.every((font) => families!.includes(font));
    }
    if (present && part.key === "ffmpeg") {
      const major = await ffmpegMajor(o.exec, findProgram("ffmpeg", path)!);
      if (major === null || major < FFMPEG_MIN_MAJOR) {
        present = false;
        label = `ffmpeg ${FFMPEG_MIN_MAJOR} or later (this machine has ${major === null ? "an ffmpeg that does not run" : `ffmpeg ${major}`})`;
        // The install puts a static build in the media folder on Linux. Elsewhere the package manager has a new one.
        if (o.platform === "linux") fix = MEDIA_INSTALL_COMMAND;
      }
    }
    items.push({ key: part.key, label, present, fix });
  }
  const python = existsSync(media.python) && (await o.exec(media.python, ["-I", "-c", `import ${PYTHON_MODULES.join(", ")}`], { timeoutMs: 120_000 })).code === 0;
  items.push({ key: "python", label: `the Python packages (${PYTHON_PACKAGES.map((p) => p.split(/[=<>]/)[0]).join(", ")})`, present: python, fix: MEDIA_INSTALL_COMMAND });
  items.push({ key: "playwright", label: `Playwright ${PLAYWRIGHT_VERSION}`, present: playwrightVersion(media) === PLAYWRIGHT_VERSION, fix: MEDIA_INSTALL_COMMAND });
  const chromium = playwrightChromium(media, o.platform);
  items.push({ key: "chromium", label: "Playwright's Chromium", present: chromium !== null, fix: MEDIA_INSTALL_COMMAND });
  if (chromium && o.platform === "linux") {
    const missing = await missingLibraries(o.exec, chromium);
    items.push({ key: "chromium-libraries", label: missing.length > 0 ? `the libraries Chromium needs (${missing.join(", ")})` : "the libraries Chromium needs", present: missing.length === 0, fix: chromiumDepsCommand(media, o.root) });
  }
  const downloads = mediaDownloads(media);
  const all = (list: MediaDownload[]) => list.every((d) => existsSync(d.path));
  items.push({ key: "asr", label: "the Whisper small.en model", present: all(downloads.asr), fix: MEDIA_INSTALL_COMMAND });
  items.push({ key: "voice", label: "the Kokoro voice", present: all(downloads.voice), fix: MEDIA_INSTALL_COMMAND });
  items.push({ key: "soundfont", label: "the GeneralUser GS SoundFont", present: all(downloads.soundfont), fix: MEDIA_INSTALL_COMMAND });
  const source = o.toolkit === undefined ? toolkitSource() : o.toolkit;
  if (source) {
    const commit = await toolkitCommit(source, o.exec);
    const copied = existsSync(join(media.tools, "COMMIT")) ? readFileSync(join(media.tools, "COMMIT"), "utf8").trim() : null;
    items.push({ key: "toolkit", label: `the media toolkit${commit ? ` at ${commit.slice(0, 12)}` : ""}`, present: copied !== null && (commit === null || copied === commit), fix: MEDIA_INSTALL_COMMAND });
  }
  const commands = ["flywheel-say", "flywheel-transcribe"].every((c) => existsSync(join(media.bin, c)));
  items.push({ key: "commands", label: "flywheel-say and flywheel-transcribe", present: commands, fix: MEDIA_INSTALL_COMMAND });
  return items;
}

/** Downloads `url` to `path`, and gives it that name only when its SHA-256 matches. */
export type DownloadVerified = (download: MediaDownload) => Promise<void>;

export const downloadVerified: DownloadVerified = async ({ url, path, sha256 }) => {
  mkdirSync(dirname(path), { recursive: true });
  const part = `${path}.part`;
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(30 * 60_000) });
  if (!res.ok || !res.body) throw new Error(`${url} answered ${res.status}`);
  const hash = createHash("sha256");
  const body = Readable.fromWeb(res.body as WebReadableStream<Uint8Array>);
  body.on("data", (chunk: Buffer) => hash.update(chunk));
  await pipeline(body, createWriteStream(part));
  const got = hash.digest("hex");
  if (got !== sha256) {
    rmSync(part, { force: true });
    throw new Error(`${url} has SHA-256 ${got}, and ${sha256} was expected`);
  }
  renameSync(part, path);
};

export interface EnsureMediaDeps {
  /** Package provisioning is confined to this instance. Locks have been verified by the worker. */
  packageEnvironment?: { python: string; node: string; cache: string } | undefined;
  exec?: Exec | undefined;
  say?: ((line: string) => void) | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  platform?: NodeJS.Platform | undefined;
  root?: boolean | undefined;
  interactive?: boolean | undefined;
  download?: DownloadVerified | undefined;
  /** The media toolkit to copy in. Default: the one this CLI carries. Null: none. */
  toolkit?: string | null | undefined;
  /** The uv to make the venv with. */
  uv?: ((paths: InstancePaths) => Promise<string>) | undefined;
}

export interface EnsureMediaResult {
  /** `found`: nothing was missing. `installed`: everything is there now. `incomplete`: a part is still missing. */
  outcome: "found" | "installed" | "incomplete";
  missing: MediaItem[];
}

const lastLine = (r: { stdout: string; stderr: string }) => (r.stderr.trim() || r.stdout.trim()).split("\n").pop() || "no output";
const LONG_MS = 30 * 60_000;

/** How to run a command as root, as in `browser-install`. Null when there is no way without a password. */
async function rootPrefix(o: { exec: Exec; say: (line: string) => void; root: boolean; interactive: boolean }, what: string): Promise<string[] | null> {
  if (o.root) return [];
  if ((await o.exec("sudo", ["-n", "true"])).code === 0) return ["sudo", "-n"];
  if (!o.interactive) return null;
  o.say(`sudo asks for your password to install ${what}.`);
  return ["sudo"];
}

/** The steps that install `parts` with `manager`. A step list is tried in order until one succeeds. */
function packageSteps(manager: PackageManager, parts: readonly SystemPart[]): { file: string; args: string[] }[][] {
  if (manager === "brew") return [[{ file: "brew", args: ["install", ...parts.flatMap((p) => p.brew)] }]];
  if (manager === "apt") {
    const install = { file: "env", args: ["DEBIAN_FRONTEND=noninteractive", "apt-get", "install", "-y", "--no-install-recommends", ...parts.flatMap((p) => p.apt)] };
    return [[install], [{ file: "env", args: ["DEBIAN_FRONTEND=noninteractive", "apt-get", "update"] }, install]];
  }
  return [[{ file: manager, args: ["install", "-y", ...parts.flatMap((p) => p.dnf)] }]];
}

async function installSystemParts(parts: SystemPart[], o: { exec: Exec; say: (line: string) => void; root: boolean; interactive: boolean; platform: NodeJS.Platform }): Promise<void> {
  const { exec, say } = o;
  const manager = await detectPackageManager(exec, o.platform);
  const fix = packageCommand(manager, parts, o.root);
  const names = parts.map((p) => p.label).join(", ");
  if (!manager) {
    say(pc.yellow(`This machine has no ${o.platform === "darwin" ? "Homebrew" : "apt-get, dnf or yum"}, so Flywheel cannot install ${names}. Install them yourself. On Debian or Ubuntu, run: ${pc.cyan(fix)}`));
    return;
  }
  const prefix = manager === "brew" ? [] : await rootPrefix(o, names);
  if (!prefix) {
    say(pc.yellow(`Installing ${names} needs root, and sudo asks for a password that only a person can type. Run this command, then ${pc.cyan(MEDIA_INSTALL_COMMAND)}: ${pc.cyan(fix)}`));
    return;
  }
  say(`Installing ${names} with ${manager === "apt" ? "apt-get" : manager}.`);
  let failure = "";
  for (const steps of packageSteps(manager, parts)) {
    failure = "";
    for (const step of steps) {
      const argv = [...prefix, step.file, ...step.args];
      const r = await exec(argv[0]!, argv.slice(1), { timeoutMs: LONG_MS });
      if (r.code !== 0) {
        failure = `${manager === "apt" ? "apt-get" : manager} failed: ${lastLine(r)}`;
        break;
      }
    }
    if (!failure) return;
  }
  say(pc.yellow(`${failure}. Run this command, then ${pc.cyan(MEDIA_INSTALL_COMMAND)}: ${pc.cyan(fix)}`));
}

/** Runs one step and says why it failed. Answers true when it succeeded. */
async function step(exec: Exec, say: (line: string) => void, what: string, file: string, args: string[], options: { env?: NodeJS.ProcessEnv; cwd?: string } = {}): Promise<boolean> {
  const r = await exec(file, args, { timeoutMs: LONG_MS, ...options });
  if (r.code === 0) return true;
  say(pc.yellow(`Could not ${what}: ${lastLine(r)}.`));
  return false;
}

function link(target: string, path: string): void {
  rmSync(path, { force: true });
  symlinkSync(target, path);
}

/** Writes `flywheel-say`, `flywheel-transcribe` and the links in the media bin. */
function writeCommands(media: MediaPaths, uv: string | null): void {
  mkdirSync(media.bin, { recursive: true });
  mkdirSync(media.lib, { recursive: true });
  writeFileSync(join(media.lib, "flywheel_say.py"), FLYWHEEL_SAY_PY);
  writeFileSync(join(media.lib, "flywheel_transcribe.py"), FLYWHEEL_TRANSCRIBE_PY);
  for (const [name, body] of [["flywheel-say", FLYWHEEL_SAY], ["flywheel-transcribe", FLYWHEEL_TRANSCRIBE]] as const) {
    writeFileSync(join(media.bin, name), body);
    chmodSync(join(media.bin, name), 0o755);
  }
  // The media tools run `python3` and expect numpy, Pillow and faster-whisper in it, and they run `yt-dlp` and `uv`.
  // A link to the venv's python would not find the venv, so these are scripts.
  for (const name of ["python3", "python"]) {
    rmSync(join(media.bin, name), { force: true });
    writeFileSync(join(media.bin, name), ["#!/bin/sh", "# Made by flywheel media install.", 'media="$(cd "$(dirname "$0")/.." && pwd)"', 'exec "$media/venv/bin/python" "$@"', ""].join("\n"));
    chmodSync(join(media.bin, name), 0o755);
  }
  const ytDlp = join(media.venv, "bin", "yt-dlp");
  if (existsSync(ytDlp)) link(ytDlp, join(media.bin, "yt-dlp"));
  if (uv && uv.includes("/")) link(uv, join(media.bin, "uv"));
}

/**
 * Copies the media toolkit into the media folder, and makes the sound-effect library from it: the engine's own
 * effects and the index the engine reads. Without the toolkit the library holds the SoundFont only.
 */
async function prepareTools(media: MediaPaths, exec: Exec, say: (line: string) => void, env: NodeJS.ProcessEnv, source: string | null): Promise<void> {
  if (source) {
    const commit = await toolkitCommit(source, exec);
    if (copyToolkit(source, commit, media.tools)) say(`Copied the media toolkit${commit ? ` at ${commit.slice(0, 12)}` : ""} to ${media.tools}.`);
  }
  const engine = join(media.tools, "video-engine");
  const sfx = join(engine, "engine", "sfx");
  if (!existsSync(join(sfx, "synth.py")) || !existsSync(media.python)) return;
  const runEnv = { ...env, ...mediaEnv(dirname(media.root), env.PATH), SFX_LIBRARY: media.sfxLibrary };
  if (!existsSync(join(media.sfxLibrary, "synth"))) {
    say("Making the video engine's sound effects.");
    if (!(await step(exec, say, "make the sound effects", media.python, ["-I", join(sfx, "synth.py"), join(media.sfxLibrary, "synth")], { env: runEnv }))) return;
  }
  if (!existsSync(join(media.sfxLibrary, "index.json"))) await step(exec, say, "index the sound effects", media.python, ["-I", join(sfx, "index.py")], { env: runEnv });
}

/**
 * A static ffmpeg in the media folder, linked into the media bin, when the system's own is missing or older than
 * `FFMPEG_MIN_MAJOR`. It needs no root.
 */
async function ensureStaticFfmpeg(media: MediaPaths, o: MediaProbe & { say: (line: string) => void; download: DownloadVerified }): Promise<void> {
  const path = searchPath(media, o.env);
  const found = findProgram("ffmpeg", path);
  const major = found ? await ffmpegMajor(o.exec, found) : null;
  if (major !== null && major >= FFMPEG_MIN_MAJOR) return;
  const build = STATIC_FFMPEG[process.arch];
  if (!build) {
    o.say(pc.yellow(`There is no static ffmpeg for Linux on ${process.arch}. Install ffmpeg ${FFMPEG_MIN_MAJOR} or later yourself.`));
    return;
  }
  o.say(major === null ? "Downloading a static ffmpeg 7." : `This machine has ffmpeg ${major}, and the video engine needs ${FFMPEG_MIN_MAJOR} or later. Downloading a static ffmpeg 7.`);
  const dir = join(media.root, "ffmpeg");
  const archive = join(dir, `${build.folder}.tar.xz`);
  try {
    if (!existsSync(archive)) await o.download({ url: build.url, path: archive, sha256: build.sha256 });
  } catch (err) {
    o.say(pc.yellow(`Could not download ffmpeg: ${err instanceof Error ? err.message : String(err)}.`));
    return;
  }
  if (!(await step(o.exec, o.say, "unpack ffmpeg", "tar", ["-xJf", archive, "-C", dir]))) return;
  mkdirSync(media.bin, { recursive: true });
  for (const name of ["ffmpeg", "ffprobe"]) if (existsSync(join(dir, build.folder, name))) link(join(dir, build.folder, name), join(media.bin, name));
}

/** Reads a short line with the free voice, to prove it runs. */
async function voiceSpeaks(media: MediaPaths, exec: Exec, say: (line: string) => void): Promise<boolean> {
  const dir = mkdtempSync(join(tmpdir(), "flywheel-say-"));
  try {
    const out = join(dir, "check.wav");
    const ok = await step(exec, say, "read a line with the Kokoro voice", join(media.bin, "flywheel-say"), ["--text", "The voice on this machine works.", "--out", out]);
    return ok && existsSync(out) && statSync(out).size > 44;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Makes sure agents have the media tools. Used by `onboard`, by `update`, and by `flywheel media install`.
 * It never throws.
 */
export async function ensureMedia(paths: InstancePaths, deps: EnsureMediaDeps = {}): Promise<EnsureMediaResult> {
  const exec = deps.exec ?? realExec;
  const say = deps.say ?? ((line: string) => console.log(line));
  const platform = deps.platform ?? process.platform;
  const root = deps.root ?? process.getuid?.() === 0;
  const interactive = deps.interactive ?? false;
  const env = deps.env ?? process.env;
  const toolkit = deps.toolkit === undefined ? toolkitSource() : deps.toolkit;
  const probe = { exec, env, platform, root, toolkit };
  const media = mediaPaths(paths.root);
  try {
    const before = await findMedia(paths, probe);
    if (before.every((item) => item.present)) {
      await prepareTools(media, exec, say, env, toolkit);
      say(`Agents have the media tools in ${media.root}. Nothing to install.`);
      return { outcome: "found", missing: [] };
    }
    say(`Installing the media tools agents use to make videos into ${media.root}. The first install downloads about 1.5 GB.`);
    const missing = new Set(before.filter((item) => !item.present).map((item) => item.key));

    // An ffmpeg that is there but too old is no package to install: the static build below takes its place.
    const parts = SYSTEM_PARTS.filter((part) => missing.has(part.key) && !(part.key === "ffmpeg" && findProgram("ffmpeg", searchPath(media, env))));
    if (parts.length > 0 && !deps.packageEnvironment) await installSystemParts(parts, { exec, say, root, interactive, platform });

    if (missing.has("ffmpeg") && platform === "linux") await ensureStaticFfmpeg(media, { exec, say, env, platform, root, download: deps.download ?? downloadVerified });

    let uv: string | null = null;
    if (missing.has("python")) {
      try {
        uv = await (deps.uv ?? (async (p: InstancePaths) => (await ensureUv(p, { exec })).uv))(paths);
        // uv puts the Python it downloads in the media folder, so the venv does not depend on a folder outside it.
        const uvEnv = { ...env, UV_PYTHON_INSTALL_DIR: join(media.root, "python") };
        if (existsSync(media.venv) && (await exec(media.python, ["-c", "pass"], { timeoutMs: 60_000 })).code !== 0) rmSync(media.venv, { recursive: true, force: true });
        say(`Making the Python environment ${media.venv}.`);
        if (existsSync(media.venv) || (await step(exec, say, "make the Python environment", uv, ["venv", "--python", PYTHON_VERSION, media.venv], { env: uvEnv }))) {
          await step(exec, say, "install the Python packages", uv, (deps.packageEnvironment ? ["pip", "sync", "--python", media.python, "--require-hashes", "--only-binary", ":all:", deps.packageEnvironment.python] : ["pip", "install", "--python", media.python, ...PYTHON_PACKAGES]), { env: uvEnv });
        }
      } catch (err) {
        say(pc.yellow(`Could not get uv: ${err instanceof Error ? err.message : String(err)}.`));
      }
    }

    if (missing.has("playwright")) {
      mkdirSync(media.node, { recursive: true });
      const manifest = join(media.node, "package.json");
      if (!existsSync(manifest)) writeFileSync(manifest, `${JSON.stringify({ name: "flywheel-media", private: true }, null, 2)}\n`);
      say(`Installing Playwright ${PLAYWRIGHT_VERSION}.`);
      if (deps.packageEnvironment) {
        copyFileSync(deps.packageEnvironment.node, join(media.node, "package-lock.json"));
        writeFileSync(manifest, JSON.stringify({ name: "flywheel-media", private: true, dependencies: { playwright: PLAYWRIGHT_VERSION } }));
        await step(exec, say, "install locked browser tools", "npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: media.node });
      } else await step(exec, say, "install Playwright", "npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts", `playwright@${PLAYWRIGHT_VERSION}`], { cwd: media.node });
    }
    const browserEnv = { ...env, PLAYWRIGHT_BROWSERS_PATH: media.browsers };
    if (existsSync(playwrightCli(media))) {
      if (!playwrightChromium(media, platform)) {
        say("Downloading Playwright's Chromium.");
        await step(exec, say, "download Playwright's Chromium", process.execPath, [playwrightCli(media), "install", "chromium"], { env: browserEnv });
      }
      const chromium = playwrightChromium(media, platform);
      if (!deps.packageEnvironment && chromium && platform === "linux" && (await missingLibraries(exec, chromium)).length > 0) {
        const prefix = await rootPrefix({ exec, say, root, interactive }, "the libraries Chromium needs");
        if (!prefix) {
          say(pc.yellow(`Chromium needs libraries that this machine does not have. Installing them needs root. Run this command, then ${pc.cyan(MEDIA_INSTALL_COMMAND)}: ${pc.cyan(chromiumDepsCommand(media, root))}`));
        } else {
          say("Installing the libraries Chromium needs.");
          const argv = [...prefix, process.execPath, playwrightCli(media), "install-deps", "chromium"];
          await step(exec, say, "install the libraries Chromium needs", argv[0]!, argv.slice(1), { env: browserEnv });
        }
      }
    }

    const downloads = mediaDownloads(media);
    for (const [key, label] of [["asr", "the Whisper small.en model"], ["voice", "the Kokoro voice"], ["soundfont", "the GeneralUser GS SoundFont"]] as const) {
      if (deps.packageEnvironment) {
        for (const asset of downloads[key]) {
          const cached = join(deps.packageEnvironment.cache, asset.sha256);
          if (!existsSync(cached)) throw new Error("Waiting for verified media asset " + asset.sha256);
          mkdirSync(dirname(asset.path), { recursive: true });
          const staging = asset.path + ".verified";
          copyFileSync(cached, staging);
          renameSync(staging, asset.path);
        }
      }
      const files = downloads[key].filter((d) => !existsSync(d.path));
      if (files.length === 0) continue;
      say(`Downloading ${label}.`);
      try {
        for (const file of files) await (deps.download ?? downloadVerified)(file);
      } catch (err) {
        say(pc.yellow(`Could not download ${label}: ${err instanceof Error ? err.message : String(err)}.`));
      }
    }

    writeCommands(media, uv);
    await prepareTools(media, exec, say, env, toolkit);

    const after = await findMedia(paths, probe);
    const still = after.filter((item) => !item.present);
    if (!still.some((item) => ["python", "voice", "commands"].includes(item.key)) && (await voiceSpeaks(media, exec, say))) say("The Kokoro voice reads text on this machine, at no cost.");
    if (still.length === 0) {
      say(`Agents have the media tools. They use them from the next start of Flywheel.`);
      return { outcome: "installed", missing: [] };
    }
    for (const item of still) say(pc.yellow(`Missing: ${item.label}. Run: ${pc.cyan(item.fix)}`));
    return { outcome: "incomplete", missing: still };
  } catch (err) {
    say(pc.yellow(`Could not set up the media tools: ${err instanceof Error ? err.message : String(err)}. Run ${pc.cyan(MEDIA_INSTALL_COMMAND)} later.`));
    return { outcome: "incomplete", missing: [] };
  }
}

/** `flywheel media install`. It exits 1 when a part is still missing. */
export function registerMediaCommand(program: Command): void {
  const media = program.command("media").description("The tools agents use to make videos: ffmpeg, fonts, Python packages, Chromium, models and a free voice");
  media.command("check").option("--root <directory>").option("--toolkit <directory>").description("Probe the instance media environment").action(async (options: {root?: string; toolkit?: string}) => {
    const paths = currentPaths(program.opts<{ instance?: string }>().instance);
    const items = await findMedia(options.root ? { ...paths, root: options.root } : paths, { exec: realExec, env: process.env, platform: process.platform, root: false, toolkit: options.toolkit });
    for (const item of items.filter(item => !item.present)) console.error(item.label);
    if (items.some(item => !item.present)) process.exitCode = 1;
  });
  media.command("provision-locked <cache> <python> <node>").option("--root <directory>").option("--toolkit <directory>").description("Install the verified package environment inside this instance").action(async (cache: string, python: string, node: string, options: {root?: string; toolkit?: string}) => {
    const paths = currentPaths(program.opts<{ instance?: string }>().instance);
    const result = await ensureMedia(options.root ? { ...paths, root: options.root } : paths, { packageEnvironment: { cache, python, node }, toolkit: options.toolkit, root: false, interactive: false });
    if (result.outcome === "incomplete") process.exitCode = 1;
  });
  media
    .command("install")
    .description("Install the media tools that are missing")
    .action(async () => {
      const paths = currentPaths(program.opts<{ instance?: string }>().instance);
      if (!readConfig(paths)) throw new Error(`There is no ${paths.config}. Run \`flywheel onboard\` first.`);
      const result = await ensureMedia(paths, { interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY) });
      if (result.outcome === "installed") console.log(`Run ${pc.cyan("flywheel service restart")} so a running server gives them to agents.`);
      if (result.outcome === "incomplete") process.exitCode = 1;
    });
}
