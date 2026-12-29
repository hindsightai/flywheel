import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import { afterEach, expect, it, vi } from "vitest";
import { inspectDeliverable } from "../../src/services/artifact-inspection";

vi.mock("node:child_process", () => ({ spawn: vi.fn(), execFile: vi.fn() }));
const platform = process.platform;
afterEach(() => {
  Object.defineProperty(process, "platform", { value: platform });
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

function simulate(error: string, code: number, interrupt?: () => void) {
  Object.defineProperty(process, "platform", { value: "linux" });
  vi.mocked(spawn).mockImplementationOnce(() => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
    setImmediate(() => {
      interrupt?.();
      child.stderr.emit("data", Buffer.from(error));
      child.emit("close", code, null);
    });
    return child as ReturnType<typeof spawn>;
  });
}
const inspect = (candidateType = "video/mp4", signal?: AbortSignal) =>
  inspectDeliverable({ path: import.meta.filename, filename: null, candidateType, signal });

it("lets Linux decoders resolve alternatives without mounting all of /etc or exposing stderr", async () => {
  simulate("ffprobe: error while loading shared libraries: libblas.so.3: cannot open shared object file: No such file or directory (private path)", 127);
  await expect(inspect()).rejects.toMatchObject({ status: 503, message: "File inspection unavailable. ffprobe could not load libblas.so.3. Check the server's decoder libraries." });
  const args = vi.mocked(spawn).mock.calls[0]![1] as string[];
  expect(args.join(" ")).toContain("--ro-bind-try /etc/alternatives /etc/alternatives");
  expect(args).not.toContain("/etc");
  expect(args).toContain("--as=536870912");
  expect(args).toContain("--unshare-all");
});

it.each<[string, number]>([["video/mp4", 120000], ["audio/mpeg", 120000], ["application/pdf", 30000]])("reports a bounded %s deadline separately from cancellation", async (type, ms) => {
  const clock = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(clock.signal);
  simulate("ignored", 1, () => clock.abort(new DOMException("Timed out", "TimeoutError")));
  await expect(inspect(type)).rejects.toMatchObject({ status: 503, message: expect.stringContaining("timed out") });
  expect(timeout).toHaveBeenCalledWith(ms);
});

it("keeps caller cancellation distinct from decoder errors", async () => {
  const controller = new AbortController();
  simulate("ignored", 1, () => controller.abort());
  await expect(inspect("video/mp4", controller.signal)).rejects.toMatchObject({ status: 503, message: expect.stringContaining("Request cancelled") });
});

it("still rejects malformed media as user input", async () => {
  simulate("Invalid data found when processing input", 1);
  await expect(inspect()).rejects.toMatchObject({ status: 400 });
});
