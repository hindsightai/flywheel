import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Exec } from "./exec";
import { PACKAGE_NAME } from "./version";

/** A dist-tag that a release is published under. `next` holds pre-releases. */
export type Channel = "latest" | "next";

const VERSION_PATTERN = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/**
 * Why a check found no version. `no-access`: the registry answered 404, 401 or 403. With no `~/.npmrc` line for the
 * scope, npm asks the public registry, and that registry answers 404. `unreachable`: any other failure.
 */
export type CheckProblem = "no-access" | "unreachable";

/**
 * The newest version on the channel, or the reason there is none. It asks for `<package>@<channel>` by name. A bare
 * `npm view <package> dist-tags.next` reads the `latest` version, so it prints nothing while the package has no
 * `latest` yet.
 */
export async function checkChannel(exec: Exec, channel: Channel): Promise<{ version: string; problem: null } | { version: null; problem: CheckProblem }> {
  const r = await exec("npm", ["view", `${PACKAGE_NAME}@${channel}`, "version"], { timeoutMs: 30_000 });
  const v = r.stdout.trim();
  if (r.code === 0 && VERSION_PATTERN.test(v)) return { version: v, problem: null };
  return { version: null, problem: /\bE40[134]\b/.test(r.stderr) ? "no-access" : "unreachable" };
}

/** The newest version on the channel, or null when npm cannot be reached or gives no version. */
export async function latestOnChannel(exec: Exec, channel: Channel): Promise<string | null> {
  return (await checkChannel(exec, channel)).version;
}

/** The release notes that the release script wrote into the package of this version. Null when npm gives none. */
export async function notesOf(exec: Exec, version: string): Promise<string[] | null> {
  const r = await exec("npm", ["view", `${PACKAGE_NAME}@${version}`, "releaseNotes", "--json"], { timeoutMs: 30_000 });
  if (r.code !== 0 || !r.stdout.trim()) return null;
  try {
    const notes: unknown = JSON.parse(r.stdout);
    return Array.isArray(notes) && notes.every((n) => typeof n === "string") ? notes : null;
  } catch {
    return null;
  }
}

/**
 * Downloads the tarball of this version into `dir` and returns its path. The path is the file that `npm pack --json`
 * names. Another tarball in `dir` is never the answer. Throws with npm's last line on a failure.
 */
export async function download(exec: Exec, version: string, dir: string): Promise<string> {
  const spec = `${PACKAGE_NAME}@${version}`;
  const packed = await exec("npm", ["pack", spec, "--json"], { cwd: dir, timeoutMs: 300_000 });
  if (packed.code !== 0) throw new Error(`npm could not download ${spec}: ${packed.stderr.trim().split("\n").pop() ?? "unknown error"}`);
  const filename = packedFilename(packed.stdout);
  if (!filename || !existsSync(join(dir, filename))) throw new Error(`npm downloaded nothing for ${spec}`);
  return join(dir, filename);
}

/** The file name in the report of `npm pack --json`. A lifecycle script can print lines before the report. */
function packedFilename(stdout: string): string | null {
  const start = stdout.search(/^\[/m);
  if (start === -1) return null;
  try {
    const report: unknown = JSON.parse(stdout.slice(start));
    const filename = Array.isArray(report) ? (report[0] as { filename?: unknown } | undefined)?.filename : undefined;
    return typeof filename === "string" && /^[^/\\]+\.tgz$/.test(filename) ? filename : null;
  } catch {
    return null;
  }
}
