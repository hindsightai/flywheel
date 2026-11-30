import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Exec } from "./exec";
import { PACKAGE_NAME } from "./version";

/** A dist-tag that a release is published under. `next` holds pre-releases. */
export type Channel = "latest" | "next";

const VERSION_PATTERN = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

const CHECK_SECONDS = 30;

/**
 * What a check of one channel found. `no-access`: the registry answered 401 or 403, or 404 for the package. With no
 * `~/.npmrc` line for the scope, npm asks the public registry, and that registry answers 404. `no-version`: npm
 * answered, and the channel has no version. `failed`: anything else. `reason` is one line for the person, with npm's
 * own error in it. `offline` is true when that error is about the network.
 */
export type ChannelCheck =
  | { version: string; problem: null }
  | { version: null; problem: "no-access" }
  | { version: null; problem: "no-version" }
  | { version: null; problem: "failed"; reason: string; offline: boolean };

export type CheckProblem = NonNullable<ChannelCheck["problem"]>;

/** The codes npm prints when it cannot get a connection to the registry. */
const NETWORK_ERROR = /\b(ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH|ENETDOWN)\b/;

/** The first line of npm's error output that says what went wrong. Null when there is none. */
function errorLine(stderr: string): string | null {
  const lines = stderr
    .split("\n")
    .filter((line) => !/^npm (warn|notice)\b/i.test(line))
    .map((line) => line.replace(/^npm (error|ERR!)/, "").trim());
  return lines.find((line) => line !== "" && !/^(code|syscall|errno) \S+$/.test(line)) ?? null;
}

/**
 * The newest version on the channel, or the reason there is none. It asks for `<package>@<channel>` by name. A bare
 * `npm view <package> dist-tags.next` reads the `latest` version, so it prints nothing while the package has no
 * `latest` yet.
 *
 * npm reports a dist-tag that the package does not have in two ways. For `latest` it exits 0 and prints nothing. For
 * any other tag it exits 1 with `E404` and "No match found for version <tag>". A package that the registry does not
 * have is `E404` with "Not Found".
 */
export async function checkChannel(exec: Exec, channel: Channel): Promise<ChannelCheck> {
  const r = await exec("npm", ["view", `${PACKAGE_NAME}@${channel}`, "version"], { timeoutMs: CHECK_SECONDS * 1000 });
  const printed = r.stdout.trim();
  if (r.code === 0 && VERSION_PATTERN.test(printed)) return { version: printed, problem: null };
  if (r.code === 0 && printed === "") return { version: null, problem: "no-version" };
  if (r.code === 0) return { version: null, problem: "failed", reason: `npm printed ${JSON.stringify(printed)} where the version belongs.`, offline: false };
  // `realExec` gives 124 for a process it stopped at the time limit.
  if (r.code === 124) return { version: null, problem: "failed", reason: `npm did not answer in ${CHECK_SECONDS} seconds.`, offline: false };
  if (/\bE404\b/.test(r.stderr) && r.stderr.includes("No match found for version")) return { version: null, problem: "no-version" };
  if (/\bE40[134]\b/.test(r.stderr)) return { version: null, problem: "no-access" };
  const line = errorLine(r.stderr);
  const reason = line === null ? `npm stopped with exit code ${r.code} and printed no error.` : `npm said: ${line}`;
  return { version: null, problem: "failed", reason, offline: NETWORK_ERROR.test(r.stderr) };
}

/** The newest version on the channel, or null when the check gives none. */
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
