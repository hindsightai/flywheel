/**
 * Issue #33: on Windows a harness installed with npm is a `.cmd` shim, and Node will not start one without a shell.
 *
 * The test runs on every operating system. It mocks `node:child_process`, so nothing starts, and records what the
 * adapter asked for. It then tells the adapter which operating system it runs for.
 */
import { EventEmitter } from "node:events";
import { promisify } from "node:util";
import type * as NodeChildProcess from "node:child_process";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { execHarness, spawnWithStreams } from "../../src/adapters/spawn";

interface RecordedCall {
  file: string;
  args: string[];
  options: Record<string, unknown>;
}

const calls = vi.hoisted(() => ({ spawn: [] as RecordedCall[], execFile: [] as RecordedCall[] }));

/** The child `spawnWithStreams` waits for: it starts, says nothing, and exits at once. */
type FakeChild = EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; stdin: EventEmitter & { end(data?: string): void }; pid: number; kill(): boolean };

function fakeChild(): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = Object.assign(new EventEmitter(), { end: () => {} });
  child.pid = 4242;
  child.kill = () => true;
  queueMicrotask(() => {
    child.emit("spawn");
    child.emit("close", 0, null);
  });
  return child;
}

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeChildProcess>();
  const execFile = (file: unknown, args: unknown, options: unknown, callback: (error: Error | null, stdout: string, stderr: string) => void) => {
    calls.execFile.push({ file: file as string, args: args as string[], options: options as Record<string, unknown> });
    callback(null, "out", "");
    return fakeChild();
  };
  // The adapter promisifies `execFile`, and Node reads this symbol to hand back the two streams. Without it the
  // promise would resolve with the first argument only.
  const promised = (file: unknown, args: unknown, options?: unknown) => new Promise<{ stdout: string; stderr: string }>((resolve, reject) => execFile(file, args, options, (error, stdout, stderr) => (error ? reject(error) : resolve({ stdout, stderr }))));
  return {
    ...actual,
    spawn: (file: unknown, args: unknown, options: unknown) => {
      calls.spawn.push({ file: file as string, args: args as string[], options: options as Record<string, unknown> });
      return fakeChild();
    },
    execFile: Object.assign(execFile, { [promisify.custom]: promised }),
  };
});

const realPlatform = process.platform;

/** Tells the adapter which operating system it runs for. Every test puts the machine back before it starts. */
function runsAs(platform: NodeJS.Platform): void {
  Object.defineProperty(process, "platform", { value: platform, configurable: true, writable: false, enumerable: true });
}

beforeEach(() => {
  calls.spawn.length = 0;
  calls.execFile.length = 0;
  runsAs(realPlatform);
});

describe("starting a harness on Windows", () => {
  it("starts a .cmd shim through cmd.exe, with the arguments escaped for it", async () => {
    runsAs("win32");
    await spawnWithStreams({ command: "C:\\npm\\claude.cmd", args: ["-p", "--append-system-prompt", "You are a writer."], stdin: null, cwd: process.cwd(), env: {}, signal: new AbortController().signal, onStdout: async () => {}, onStderr: async () => {}, onSpawn: async () => {} });
    expect(calls.spawn).toHaveLength(1);
    const call = calls.spawn[0]!;
    // cmd.exe reads some characters as its own, so each argument is quoted and escaped. Without the quotes an
    // argument with a space reaches the CLI as several arguments.
    expect(call.file).toBe("cmd.exe");
    expect(call.args).toEqual(["/d", "/s", "/c", expect.stringContaining("^\"You^ are^ a^ writer.^\"")]);
    expect(call.args[3]).toContain("C:\\npm\\claude.cmd");
    expect(call.options).toMatchObject({ windowsVerbatimArguments: true });
  });

  it("starts a shim in node_modules\\.bin with each argument escaped twice, because cmd.exe reads them again", async () => {
    runsAs("win32");
    await spawnWithStreams({ command: "C:\\work\\node_modules\\.bin\\codex.cmd", args: ["exec"], stdin: null, cwd: process.cwd(), env: {}, signal: new AbortController().signal, onStdout: async () => {}, onStderr: async () => {}, onSpawn: async () => {} });
    expect(calls.spawn[0]!.args[3]).toContain(String.raw`^^^"exec^^^"`);
  });

  it("runs the version probe of a .cmd shim through cmd.exe, which execFile will not start", async () => {
    runsAs("win32");
    const result = await execHarness("C:\\npm\\claude.cmd", ["--version"], { timeout: 1000 });
    expect(result).toEqual({ stdout: "out", stderr: "" });
    expect(calls.execFile).toHaveLength(1);
    const call = calls.execFile[0]!;
    expect(call.file).toBe("cmd.exe");
    expect(call.args).toEqual(["/d", "/s", "/c", expect.stringContaining("^\"--version^\"")]);
    expect(call.options).toMatchObject({ timeout: 1000, windowsVerbatimArguments: true });
  });
});

describe("starting a harness on this operating system", () => {
  it("starts the file as it was given, with no shell and no escaping", async () => {
    await spawnWithStreams({ command: "/opt/claude/bin/claude", args: ["-p", "a prompt with spaces"], stdin: null, cwd: process.cwd(), env: {}, signal: new AbortController().signal, onStdout: async () => {}, onStderr: async () => {}, onSpawn: async () => {} });
    expect(calls.spawn).toHaveLength(1);
    const call = calls.spawn[0]!;
    expect(call.file).toBe("/opt/claude/bin/claude");
    expect(call.args).toEqual(["-p", "a prompt with spaces"]);
    expect(call.options.windowsVerbatimArguments).toBeUndefined();
  });

  it("runs the version probe with execFile as it was given", async () => {
    await execHarness("/opt/claude/bin/claude", ["--version"], { timeout: 1000 });
    expect(calls.execFile).toHaveLength(1);
    const call = calls.execFile[0]!;
    expect(call.file).toBe("/opt/claude/bin/claude");
    expect(call.args).toEqual(["--version"]);
    expect(call.options).toMatchObject({ timeout: 1000 });
  });
});