import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { Exec } from "./exec";
import { PACKAGE_NAME } from "./version";

/** A dist-tag that a release is published under. `next` holds pre-releases. */
export type Channel = "latest" | "next";

const VERSION_PATTERN = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/** The newest version on the channel, or null when npm cannot be reached or gives no version. */
export async function latestOnChannel(exec: Exec, channel: Channel): Promise<string | null> {
  const r = await exec("npm", ["view", PACKAGE_NAME, `dist-tags.${channel}`], { timeoutMs: 30_000 });
  const v = r.stdout.trim();
  return r.code === 0 && VERSION_PATTERN.test(v) ? v : null;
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

/** Downloads the tarball of this version into `dir` and returns its path. Throws with npm's last line on a failure. */
export async function download(exec: Exec, version: string, dir: string): Promise<string> {
  const spec = `${PACKAGE_NAME}@${version}`;
  const packed = await exec("npm", ["pack", spec], { cwd: dir, timeoutMs: 300_000 });
  if (packed.code !== 0) throw new Error(`npm could not download ${spec}: ${packed.stderr.trim().split("\n").pop() ?? "unknown error"}`);
  const tarball = readdirSync(dir).find((f) => f.endsWith(".tgz"));
  if (!tarball) throw new Error(`npm downloaded nothing for ${spec}`);
  return join(dir, tarball);
}
