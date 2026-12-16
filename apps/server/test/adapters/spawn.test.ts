import { childEnvironment, spawnWithStreams } from "../../src/adapters/spawn";

describe("spawnWithStreams", () => {
  it("streams stdout and stderr in order as they arrive, reports exit code, and feeds stdin", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const r = await spawnWithStreams({ command: process.execPath, args: ["-e", "process.stdin.on('data', d => { process.stdout.write('got ' + d); process.stderr.write('warn\\n'); process.exit(3) })"], stdin: "hi\n", cwd: process.cwd(), env: {}, signal: new AbortController().signal, onStdout: async (c) => { out.push(c); }, onStderr: async (c) => { err.push(c); }, onSpawn: async () => {} });
    expect(out.join("")).toBe("got hi\n");
    expect(err.join("")).toBe("warn\n");
    expect(r).toMatchObject({ exitCode: 3, signal: null, timedOut: false });
  });
  it("kills the process group on abort with the grace period and reports the signal", async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const r = await spawnWithStreams({ command: process.execPath, args: ["-e", "setInterval(() => {}, 1000)"], stdin: null, cwd: process.cwd(), env: {}, signal: controller.signal, graceMs: 200, onStdout: async () => {}, onStderr: async () => {}, onSpawn: async () => {} });
    expect(r.exitCode).toBeNull();
    expect(["SIGTERM", "SIGKILL"]).toContain(r.signal);
    expect(r.aborted).toBe(true);
  });
  it("a child that exits without reading its stdin is a normal result, never an unhandled EPIPE", async () => {
    const r = await spawnWithStreams({ command: process.execPath, args: ["-e", "process.exit(0)"], stdin: "x".repeat(4 * 1024 * 1024), cwd: process.cwd(), env: {}, signal: new AbortController().signal, onStdout: async () => {}, onStderr: async () => {}, onSpawn: async () => {} });
    expect(r).toMatchObject({ exitCode: 0, spawnError: null });
    await new Promise((resolve) => setTimeout(resolve, 50)); // a late 'error' on stdin would surface here as an unhandled error
  });
  it("reports a missing binary as a spawn error, not a throw", async () => {
    const r = await spawnWithStreams({ command: "/definitely/not/here", args: [], stdin: null, cwd: process.cwd(), env: {}, signal: new AbortController().signal, onStdout: async () => {}, onStderr: async () => {}, onSpawn: async () => {} });
    expect(r.spawnError).toMatch(/ENOENT/);
  });
});

describe("childEnvironment", () => {
  it("passes through the login, proxy, certificate, locale, and provider-key variables and nothing else, with the run's own FLYWHEEL_* on top", () => {
    const base = { PATH: "/bin", HOME: "/Users/me", ANTHROPIC_API_KEY: "sk", OPENAI_API_KEY: "ok", CLAUDE_CONFIG_DIR: "/cfg", XDG_CONFIG_HOME: "/xdg", HTTPS_PROXY: "p", no_proxy: "localhost", SSL_CERT_FILE: "/ca.pem", NODE_EXTRA_CA_CERTS: "/extra.pem", TZ: "UTC", LOGNAME: "me", FLYWHEEL_DATABASE_URL: "postgres://secret", FLYWHEEL_API_KEY: "parent", CLAUDECODE: "1", AWS_SECRET_ACCESS_KEY: "nope" };
    const env = childEnvironment({ FLYWHEEL_API_KEY: "child", FLYWHEEL_RUN_ID: "r" }, base);
    expect(env).toEqual({ PATH: "/bin", HOME: "/Users/me", ANTHROPIC_API_KEY: "sk", OPENAI_API_KEY: "ok", CLAUDE_CONFIG_DIR: "/cfg", XDG_CONFIG_HOME: "/xdg", HTTPS_PROXY: "p", no_proxy: "localhost", SSL_CERT_FILE: "/ca.pem", NODE_EXTRA_CA_CERTS: "/extra.pem", TZ: "UTC", LOGNAME: "me", FLYWHEEL_API_KEY: "child", FLYWHEEL_RUN_ID: "r" });
  });
});
