import type { Logger } from "../../src/log";
import type { ProviderContext, SandboxProviderModule } from "../../src/environments/contract";
import { createSandboxBackend } from "../../src/environments/sandbox";

const silentLog: Logger = { debug() {}, info() {}, warn() {}, error() {} };
const ctx: ProviderContext = { companyId: "c", environmentId: "e", name: "n", config: {}, credentials: {}, log: silentLog };
const lease = { providerLeaseId: "l", metadata: {}, remoteCwd: "/workspace" };
const providerAnswering = (stdout: string, stderr: string) => ({ exec: async () => ({ exitCode: 3, stdout, stderr, timedOut: false, startFailure: null }) }) as unknown as SandboxProviderModule;
const request = (over: { onStdout?: (c: string) => Promise<void>; onStderr?: (c: string) => Promise<void> }) => ({ command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, signal: new AbortController().signal, onStdout: async () => {}, onStderr: async () => {}, onSpawn: async () => {}, ...over });

describe("the sandbox backend", () => {
  it("keeps the exit code when the output handler throws, because exec never throws", async () => {
    const boom = async () => {
      throw new Error("invalid byte sequence");
    };
    const backend = createSandboxBackend({ provider: providerAnswering("out", "err"), ctx, lease });
    await expect(backend.exec(request({ onStdout: boom, onStderr: boom }))).resolves.toMatchObject({ exitCode: 3, spawnError: null });
  });

  it("still calls the stderr handler when the stdout handler throws", async () => {
    const seen: string[] = [];
    const backend = createSandboxBackend({ provider: providerAnswering("out", "err"), ctx, lease });
    await backend.exec(request({ onStdout: async () => { throw new Error("no"); }, onStderr: async (c) => void seen.push(c) }));
    expect(seen).toEqual(["err"]);
  });
});
