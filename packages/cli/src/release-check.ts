import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { InstanceConfig } from "./config";
import type { Exec } from "./exec";
import type { InstancePaths } from "./home";
import { checkChannel, notesOf, type Channel, type CheckProblem } from "./registry";
import { compareVersions, VERSION } from "./version";

/**
 * What the daily check found. The server reads it and tells the web app. `latest` and `notes` are null when the
 * current version is the newest. `checkFailedAt` is set when the last check gave no version. The fields before it then
 * hold the last good answer.
 */
export interface ReleaseCheck {
  checkedAt: string | null;
  channel: Channel;
  current: string;
  latest: string | null;
  notes: string[] | null;
  checkFailedAt?: string;
  /**
   * Why the last check gave no version. `no-access`: the registry refused this machine's token, or it has none.
   * `no-version`: the channel has no version. `failed`: npm gave an error or no answer.
   */
  checkProblem?: CheckProblem;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** `<instance>/release.json`. `childEnv` gives the server this path as FLYWHEEL_RELEASE_FILE. */
export function releaseFile(paths: InstancePaths): string {
  return join(paths.root, "release.json");
}

/** The last answer, or null when there is no file or it cannot be read. */
export function readReleaseFile(paths: InstancePaths): ReleaseCheck | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(releaseFile(paths), "utf8"));
    return typeof parsed === "object" && parsed !== null && "channel" in parsed ? (parsed as ReleaseCheck) : null;
  } catch {
    return null;
  }
}

function newer(latest: string, current: string): boolean {
  try {
    return compareVersions(latest, current) > 0;
  } catch {
    return false;
  }
}

/**
 * Asks the registry for the newest version on the channel and writes the answer to `release.json`. It never
 * downloads. A failure keeps the last good answer and sets `checkFailedAt`.
 */
export async function checkForRelease(
  paths: InstancePaths,
  config: InstanceConfig,
  exec: Exec,
  options: { current?: string; now?: () => Date } = {},
): Promise<ReleaseCheck> {
  const current = options.current ?? VERSION;
  const now = (options.now ?? (() => new Date()))().toISOString();
  const channel: Channel = config.release?.channel ?? "latest";
  const check = await checkChannel(exec, channel);
  let answer: ReleaseCheck;
  if (check.version === null) {
    const previous = readReleaseFile(paths);
    answer = { ...(previous ?? { checkedAt: null, channel, current, latest: null, notes: null }), checkFailedAt: now, checkProblem: check.problem };
  } else if (newer(check.version, current)) {
    answer = { checkedAt: now, channel, current, latest: check.version, notes: (await notesOf(exec, check.version)) ?? [] };
  } else {
    answer = { checkedAt: now, channel, current, latest: null, notes: null };
  }
  // A rename, so the server never reads half a file.
  const file = releaseFile(paths);
  writeFileSync(`${file}.partial`, `${JSON.stringify(answer, null, 2)}\n`);
  renameSync(`${file}.partial`, file);
  return answer;
}

/**
 * Runs `check` 1 minute after start and then every 24 hours. A check that throws goes to `onError`, and the schedule
 * continues. Returns a function that stops the schedule.
 */
export function scheduleReleaseChecks(
  check: () => unknown,
  options: { firstDelayMs?: number; intervalMs?: number; onError?: (err: unknown) => void } = {},
): () => void {
  // The check runs inside a promise, so an error it throws before it returns one also reaches `onError`. A throw in a
  // timer callback would end the supervisor.
  const run = () => {
    void Promise.resolve()
      .then(check)
      .catch((err: unknown) => options.onError?.(err));
  };
  let interval: ReturnType<typeof setInterval> | null = null;
  const first = setTimeout(() => {
    run();
    interval = setInterval(run, options.intervalMs ?? DAY_MS);
    interval.unref?.();
  }, options.firstDelayMs ?? 60_000);
  first.unref?.();
  return () => {
    clearTimeout(first);
    if (interval) clearInterval(interval);
  };
}
