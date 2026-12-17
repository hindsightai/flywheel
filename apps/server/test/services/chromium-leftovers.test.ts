import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { killLeftovers, killProcess, listProcesses, ownBrowserFolderOf, userDataDirOf, type ProcessLine } from "../../src/services/chromium-leftovers";

/**
 * Part E, Task E5: the guard. The server kills only a Chromium main process whose command line names a folder under
 * its own browser folder. Every other process stays, whatever its command line says.
 */
const BROWSERS = "/home/flywheel/.flywheel/default/browsers";
const MAC = "/home/flywheel/.flywheel/default/browsers/chrome/mac/131/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";
const chrome = (dir: string, extra = "") => `${MAC} --headless=new --remote-debugging-port=0 --user-data-dir=${dir} --window-size=1280,800${extra} about:blank`;

it("reads the parent pid and command independently of the process start date", async () => {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", "browser-parent-fixture"], { stdio: "ignore" });
  try {
    const [line] = await listProcesses(child.pid!);
    expect(line).toMatchObject({ pid: child.pid, parentPid: process.pid });
    expect(line?.args).toContain("browser-parent-fixture");
    expect(line?.startedAt).toBeGreaterThan(0);
  } finally {
    child.kill();
  }
});

describe("the folder of a process", () => {
  it("reads a user-data-dir with a space in it", () => {
    expect(userDataDirOf(chrome(`${BROWSERS}/profiles/my profile`))).toBe(`${BROWSERS}/profiles/my profile`);
  });

  it("names the folder of an own Chromium main process", () => {
    expect(ownBrowserFolderOf({ pid: 10, startedAt: 1_000, args: chrome(`${BROWSERS}/profiles/connection-1`) }, BROWSERS)).toBe(`${BROWSERS}/profiles/connection-1`);
    expect(ownBrowserFolderOf({ pid: 10, startedAt: 1_000, args: `/usr/bin/chromium --remote-debugging-port=0 --user-data-dir=${BROWSERS}/sessions/s1 about:blank` }, BROWSERS)).toBe(`${BROWSERS}/sessions/s1`);
  });

  it.each<[string, ProcessLine]>([
    ["a person's own Chrome", { pid: 11, startedAt: 1_000, args: `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --user-data-dir=/Users/me/Library/Chrome` }],
    ["a Chromium on another folder", { pid: 12, startedAt: 1_000, args: `/usr/bin/chromium --remote-debugging-port=9222 --user-data-dir=/tmp/other` }],
    ["a folder that only starts with the same letters", { pid: 13, startedAt: 1_000, args: `/usr/bin/chromium --remote-debugging-port=0 --user-data-dir=${BROWSERS}-copy/profiles/x` }],
    ["a folder that climbs out with ..", { pid: 14, startedAt: 1_000, args: `/usr/bin/chromium --remote-debugging-port=0 --user-data-dir=${BROWSERS}/../secrets` }],
    ["the browser folder itself", { pid: 15, startedAt: 1_000, args: `/usr/bin/chromium --remote-debugging-port=0 --user-data-dir=${BROWSERS}` }],
    ["a renderer of an own Chromium", { pid: 16, startedAt: 1_000, args: `/usr/bin/chromium --type=renderer --remote-debugging-port=0 --user-data-dir=${BROWSERS}/profiles/x` }],
    ["a Chromium with no debugging port", { pid: 17, startedAt: 1_000, args: `/usr/bin/chromium --user-data-dir=${BROWSERS}/profiles/x` }],
    ["another program that names the folder", { pid: 18, startedAt: 1_000, args: `/usr/bin/python3 tool.py --remote-debugging-port=0 --user-data-dir=${BROWSERS}/profiles/x` }],
    ["a shell that greps for the folder", { pid: 19, startedAt: 1_000, args: `grep -- --remote-debugging-port --user-data-dir=${BROWSERS}/profiles/x` }],
  ])("never names %s", (_what, line) => {
    expect(ownBrowserFolderOf(line, BROWSERS)).toBeNull();
  });
});

describe("killLeftovers", () => {
  const lines: ProcessLine[] = [
    { pid: 100, startedAt: 1_000, args: chrome(`${BROWSERS}/profiles/connection-1`) },
    { pid: 101, startedAt: 1_000, args: chrome(`${BROWSERS}/profiles/connection-2`) },
    { pid: 102, startedAt: 1_000, args: chrome(`${BROWSERS}/sessions/s9`) },
    { pid: 103, startedAt: 1_000, args: `/usr/bin/chromium --remote-debugging-port=9222 --user-data-dir=/tmp/other` },
    { pid: 104, startedAt: 1_000, args: `/usr/bin/node server.js` },
  ];

  it("kills each own Chromium this process did not launch, and nothing else", async () => {
    const killed: number[] = [];
    const freed = await killLeftovers({ browsersDir: BROWSERS, ownPids: new Set([101]), list: async () => lines, kill: (pid) => void killed.push(pid) });
    expect(killed).toEqual([100, 102]);
    expect(freed).toEqual([`${BROWSERS}/profiles/connection-1`, `${BROWSERS}/sessions/s9`]);
  });

  it("kills only on the folders it is given", async () => {
    const killed: number[] = [];
    await killLeftovers({ browsersDir: BROWSERS, ownPids: new Set(), only: [`${BROWSERS}/profiles/connection-2`], list: async () => lines, kill: (pid) => void killed.push(pid) });
    expect(killed).toEqual([101]);
  });

  it("reads each process again just before the kill, and spares one whose command line or start time changed", async () => {
    const killed: number[] = [];
    // Between the list and the kill, pid 100 exited and a new process took its pid, and pid 102 is now another program.
    const again = new Map<number, ProcessLine>([
      [100, { ...lines[0]!, startedAt: 9_000 }],
      [102, { ...lines[2]!, args: "/usr/bin/node other.js" }],
    ]);
    const list = async (pid?: number) => (pid === undefined ? lines : [again.get(pid) ?? lines.find((line) => line.pid === pid)!].filter(Boolean));
    expect(await killLeftovers({ browsersDir: BROWSERS, ownPids: new Set(), list, kill: (pid) => void killed.push(pid) })).toEqual([`${BROWSERS}/profiles/connection-2`]);
    expect(killed).toEqual([101]);
  });

  it("spares a process that is gone by the time of the kill", async () => {
    const killed: number[] = [];
    const list = async (pid?: number) => (pid === undefined ? lines : []);
    expect(await killLeftovers({ browsersDir: BROWSERS, ownPids: new Set(), list, kill: (pid) => void killed.push(pid) })).toEqual([]);
    expect(killed).toEqual([]);
  });

  it("kills nothing when the process list cannot be read", async () => {
    const killed: number[] = [];
    expect(await killLeftovers({ browsersDir: BROWSERS, ownPids: new Set(), list: async () => [], kill: (pid) => void killed.push(pid) })).toEqual([]);
    expect(killed).toEqual([]);
  });
});

/** 2026-11-25: a SIGKILL lost a person's Google sign-in. A left-over Chromium gets SIGTERM and time to write its profile. */
describe("the kill of a left-over", () => {
  it("sends SIGTERM and waits until the process has exited", async () => {
    const dir = mkdtempSync(join(tmpdir(), "leftover-kill-"));
    const written = join(dir, "cookies-written");
    try {
      // The shell says when its trap is set. A fixed wait of 200 ms was too short on a busy machine, and SIGTERM ended the shell before the trap.
      const ready = join(dir, "trap-set");
      const child = spawn("sh", ["-c", `trap 'sleep 0.3; touch "${written}"; exit 0' TERM; touch "${ready}"; while true; do sleep 0.05; done`], { stdio: "ignore" });
      for (const until = Date.now() + 10_000; !existsSync(ready) && Date.now() < until; ) await new Promise((done) => setTimeout(done, 20));
      expect(existsSync(ready)).toBe(true);
      await killProcess(child.pid!);
      expect(existsSync(written)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
