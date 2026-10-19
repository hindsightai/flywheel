import { spawn } from "node:child_process";
import { chmodSync, createWriteStream, existsSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { realExec, type Exec } from "./exec";
import type { InstancePaths } from "./home";

export const UV_VERSION = "0.9.3";
const MIN_UV = [0, 9, 0] as const;

export function uvAssetName(platform: NodeJS.Platform, arch: string): string {
  const cpu = arch === "arm64" ? "aarch64" : arch === "x64" ? "x86_64" : null;
  const os = platform === "darwin" ? "apple-darwin" : platform === "linux" ? "unknown-linux-gnu" : null;
  if (!cpu || !os) throw new Error(`uv download is not supported on ${platform}/${arch}; install uv yourself (https://docs.astral.sh/uv/) and rerun.`);
  return `uv-${cpu}-${os}.tar.gz`;
}

export function uvDownloadUrl(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string {
  return `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${uvAssetName(platform, arch)}`;
}

function parseVersion(stdout: string): string | null {
  return stdout.match(/\buv(?:x)?\s+(\d+\.\d+\.\d+)/)?.[1] ?? null;
}

function newEnough(version: string): boolean {
  const [a, b, c] = version.split(".").map(Number) as [number, number, number];
  const [x, y, z] = MIN_UV;
  return a > x || (a === x && (b > y || (b === y && c >= z)));
}

/** Streams the release tarball into `into` and leaves `into/uv` and `into/uvx` executable. The archive holds `uv-<triple>/{uv,uvx}`. */
export async function downloadUv(url: string, into: string): Promise<void> {
  mkdirSync(into, { recursive: true, mode: 0o755 });
  const tmp = join(tmpdir(), `uv-${process.pid}.tar.gz`);
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(120_000) });
  if (!res.ok || !res.body) throw new Error(`Downloading uv failed: ${res.status} ${url}`);
  await pipeline(res.body as unknown as NodeJS.ReadableStream, createWriteStream(tmp));
  await new Promise<void>((resolve, reject) => {
    const tar = spawn("tar", ["-xzf", tmp, "-C", into, "--strip-components=1"], { stdio: "ignore" });
    tar.once("error", reject);
    tar.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`tar exited with ${code}`))));
  });
  rmSync(tmp, { force: true });
  const binary = join(into, "uv");
  if (!existsSync(binary)) throw new Error(`uv archive did not contain a uv binary (${url})`);
  chmodSync(binary, 0o755);
  if (existsSync(join(into, "uvx"))) chmodSync(join(into, "uvx"), 0o755);
}

export interface EnsureUvResult {
  /** The command to run: "uv" from PATH or the absolute downloaded path. */
  uv: string;
  source: "path" | "downloaded";
  version: string;
}

/**
 * A uv the user never has to know about: a new-enough one on PATH is used as is, otherwise the pinned standalone
 * build is downloaded into `<home>/bin` once and reused (no shell installer, no sudo, nothing added to PATH).
 */
export async function ensureUv(paths: InstancePaths, deps: { exec?: Exec; download?: typeof downloadUv } = {}): Promise<EnsureUvResult> {
  const exec = deps.exec ?? realExec;
  const download = deps.download ?? downloadUv;
  const onPath = await exec("uv", ["--version"]);
  const pathVersion = onPath.code === 0 ? parseVersion(onPath.stdout) : null;
  if (pathVersion && newEnough(pathVersion)) return { uv: "uv", source: "path", version: pathVersion };
  // A previous download is reused; the probe only runs when the file is there, so a first run downloads
  // rather than shelling out to a path that cannot exist.
  const localVersion = existsSync(paths.uv) ? parseVersion((await exec(paths.uv, ["--version"])).stdout) : null;
  if (!(localVersion && newEnough(localVersion))) await download(uvDownloadUrl(), paths.bin);
  const after = await exec(paths.uv, ["--version"]);
  const version = after.code === 0 ? parseVersion(after.stdout) : null;
  if (!version) throw new Error(`uv was downloaded to ${paths.uv} but does not run (${after.stderr.trim() || "no output"}).`);
  return { uv: paths.uv, source: "downloaded", version };
}
