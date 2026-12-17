import { readFile, stat } from "node:fs/promises";
import type { SpawnOptions, SpawnResult } from "../../src/adapters/spawn";
import { makeContext } from "../../src/adapters/test-support";
import { createProcessAdapter } from "../../src/adapters/process";
import { createSshBackend } from "../../src/environments/ssh";

const ok: SpawnResult = { exitCode: 0, signal: null, aborted: false, timedOut: false, spawnError: null };

/** Nothing in this suite opens a socket: the backend is built around a spawner, and the tests inject theirs. */
const spy = () => {
  const calls: SpawnOptions[] = [];
  return {
    calls,
    spawn: async (o: SpawnOptions): Promise<SpawnResult> => {
      calls.push(o);
      await o.onStdout("ok");
      return { ...ok };
    },
  };
};

const aRequest = (over: Partial<Parameters<ReturnType<typeof createSshBackend>["exec"]>[0]> = {}) => ({
  command: "true",
  args: [] as string[],
  stdin: null,
  cwd: "/w",
  env: {} as Record<string, string>,
  signal: new AbortController().signal,
  onStdout: async () => {},
  onStderr: async () => {},
  onSpawn: async () => {},
  ...over,
});

describe("the ssh backend", () => {
  it("runs the command through ssh with batch mode and a connect timeout", async () => {
    const s = spy();
    const backend = createSshBackend({ config: { host: "build.internal", user: "flywheel", port: 2222 }, credentials: {}, spawn: s.spawn });
    await backend.exec(aRequest({ command: "node", args: ["-v"], env: { A: "1" } }));
    const call = s.calls[0]!;
    expect(call.command).toBe("ssh");
    expect(call.args).toEqual([
      "-o",
      "BatchMode=yes",
      "-o",
      "StrictHostKeyChecking=accept-new",
      "-o",
      "ConnectTimeout=10",
      "-p",
      "2222",
      "flywheel@build.internal",
      "--",
      `cd '/w' && exec env A='1' 'node' '-v'`,
    ]);
  });

  it.each([
    [undefined, undefined, "exec env "],
    [undefined, "/remote/project", "cd '/remote/project' && exec env "],
    ["/remote/work", "/remote/project", "cd '/remote/work' && exec env "],
  ])("runs the process harness with remoteCwd %s and harness cwd %s", async (remoteCwd, cwd, prefix) => {
    const s = spy();
    const backend = createSshBackend({ config: { host: "h", user: "u", remoteCwd }, credentials: {}, spawn: s.spawn });
    const result = await createProcessAdapter().execute(makeContext({
      config: { command: "pwd", cwd },
      defaultCwd: "/server/agent/task",
      exec: backend,
    }));
    expect(result.failureCode).toBeNull();
    const script = s.calls[0]!.args.at(-1)!;
    expect(script.startsWith(prefix!)).toBe(true);
    expect(script).not.toContain("/server/agent/task");
  });

  it("applies the port the field declares when the configuration names none", async () => {
    const s = spy();
    await createSshBackend({ config: { host: "h", user: "u" }, credentials: {}, spawn: s.spawn }).exec(aRequest());
    expect(s.calls[0]!.args).toContain("22");
  });

  it("writes a private key to a 0600 file, keeps it off the command line, and unlinks it afterwards", async () => {
    const s = spy();
    const backend = createSshBackend({
      config: { host: "h", user: "u", privateKey: { secretKey: "SSH_PRIVATE_KEY" } },
      credentials: { SSH_PRIVATE_KEY: "-----BEGIN OPENSSH PRIVATE KEY-----\n" },
      spawn: s.spawn,
    });
    await backend.exec(aRequest());
    const call = s.calls[0]!;
    const i = call.args.indexOf("-i");
    expect(i).toBeGreaterThan(-1);
    const keyPath = call.args[i + 1]!;
    expect(call.args.join(" ")).not.toContain("BEGIN OPENSSH");
    await expect(stat(keyPath)).rejects.toThrow(); // unlinked in the finally, not left in the temp directory
  });

  it("the key is on disk, owner-only, for exactly the life of the call", async () => {
    let seen: { mode: number; content: string } | null = null;
    const spawn = async (o: SpawnOptions): Promise<SpawnResult> => {
      const path = o.args[o.args.indexOf("-i") + 1]!;
      seen = { mode: (await stat(path)).mode & 0o777, content: await readFile(path, "utf8") };
      return { ...ok };
    };
    await createSshBackend({ config: { host: "h", user: "u", privateKey: { secretKey: "K" } }, credentials: { K: "key-material" }, spawn }).exec(aRequest());
    // Mode and content are read by the spawner, which is the only moment the file is meant to exist.
    expect(seen).toEqual({ mode: 0o600, content: "key-material\n" });
  });

  it("passes stdin through ssh's own stdin rather than staging a remote file", async () => {
    const s = spy();
    await createSshBackend({ config: { host: "h", user: "u" }, credentials: {}, spawn: s.spawn }).exec(aRequest({ command: "cat", stdin: "the prompt" }));
    expect(s.calls[0]!.stdin).toBe("the prompt");
  });

  it("merges the environment's own variables over the run's", async () => {
    const s = spy();
    await createSshBackend({ config: { host: "h", user: "u" }, credentials: {}, envVars: { PATH: "/opt/bin" }, spawn: s.spawn }).exec(aRequest({ env: { FLYWHEEL_RUN_ID: "r1" } }));
    expect(s.calls[0]!.args.at(-1)).toBe(`cd '/w' && exec env FLYWHEEL_RUN_ID='r1' PATH='/opt/bin' 'true'`);
  });

  it("enforces the caller's ceiling itself, which is what a remote backend is for", async () => {
    const spawn = (o: SpawnOptions): Promise<SpawnResult> =>
      new Promise((resolve) => {
        o.signal.addEventListener("abort", () => resolve({ exitCode: null, signal: "SIGTERM", aborted: true, timedOut: false, spawnError: null }), { once: true });
      });
    const r = await createSshBackend({ config: { host: "h", user: "u" }, credentials: {}, spawn }).exec(aRequest({ timeoutMs: 20 }));
    // `aborted` stays false: nobody cancelled this run, the ceiling ran out.
    expect(r).toMatchObject({ timedOut: true, aborted: false, exitCode: null });
  });

  it("uses the environment's remoteCwd when the caller has no remote path of its own", () => {
    expect(createSshBackend({ config: { host: "h", user: "u", remoteCwd: "/srv/work" }, credentials: {}, spawn: spy().spawn }).cwd).toBe("/srv/work");
  });

  it("is kind `ssh`", () => {
    expect(createSshBackend({ config: { host: "h", user: "u" }, credentials: {}, spawn: spy().spawn }).kind).toBe("ssh");
  });
});
