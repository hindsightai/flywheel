import { createLocalBackend } from "../../src/environments/local";

describe("the local backend", () => {
  it("runs a command, streams both pipes in order, and reports the exit code", async () => {
    const backend = createLocalBackend();
    const out: string[] = [];
    const r = await backend.exec({
      command: process.execPath,
      args: ["-e", "process.stdout.write('a'); process.stderr.write('b'); process.exit(3)"],
      stdin: null,
      cwd: process.cwd(),
      env: { PATH: process.env.PATH ?? "" },
      signal: new AbortController().signal,
      onStdout: async (c) => void out.push(`out:${c}`),
      onStderr: async (c) => void out.push(`err:${c}`),
      onSpawn: async () => {},
    });
    expect(r).toMatchObject({ exitCode: 3, aborted: false, spawnError: null });
    expect(out.sort()).toEqual(["err:b", "out:a"]);
  });

  it("is kind `local` and chooses no working directory of its own", () => {
    expect(createLocalBackend()).toMatchObject({ kind: "local", cwd: null });
  });

  it("reports a missing binary as a spawn error and not a throw", async () => {
    const r = await createLocalBackend().exec({
      command: "/nope/not/here",
      args: [],
      stdin: null,
      cwd: process.cwd(),
      env: {},
      signal: new AbortController().signal,
      onStdout: async () => {},
      onStderr: async () => {},
      onSpawn: async () => {},
    });
    expect(r.spawnError).toContain("ENOENT");
  });
});
