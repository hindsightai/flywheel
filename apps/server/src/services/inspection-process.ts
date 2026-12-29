import { execFile, spawn } from "node:child_process";
import { realpath } from "node:fs/promises";
import { DomainError, ValidationError } from "../errors";

export const unavailable = (reason: string) =>
  new DomainError("inspection_unavailable", 503, "File inspection unavailable. " + reason, { retryable: true });
export const invalid = (message: string) => new ValidationError(message, { field: "file" });

const env = { PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", LC_ALL: "C", HOME: "/nonexistent" };
const limit = 512 * 1024 * 1024;
type Program = "ffprobe" | "ffmpeg" | "pdfinfo" | "python3";

// Only the staged object and system runtime are visible. No shell or user-supplied arguments.
function command(path: string, tool: Program, args: string[]) {
  const input = (name: string) => (args.includes("@input") ? args.map((a) => (a === "@input" ? name : a)) : [...args, name]);
  if (process.platform === "darwin") {
    const profile = `(version 1)(deny default)(import "system.sb")(deny network*)
      (allow process-exec sysctl-read file-read-metadata)
      (allow file-read* (subpath "/opt/homebrew/bin") (subpath "/opt/homebrew/Cellar")
        (subpath "/opt/homebrew/lib") (subpath "/usr/local/Cellar")
        (subpath "/Library/Developer/CommandLineTools") (literal ${JSON.stringify(path)}))`;
    return ["/usr/bin/sandbox-exec", "-p", profile, tool, ...input(path)];
  }
  if (process.platform === "linux") {
    return [
      "/usr/bin/bwrap",
      "--unshare-all",
      "--die-with-parent",
      "--clearenv",
      "--setenv",
      "PATH",
      "/usr/bin:/bin",
      "--setenv",
      "LC_ALL",
      "C",
      // Bound glibc arena reservations so decoder threads fit within RLIMIT_AS.
      "--setenv",
      "MALLOC_ARENA_MAX",
      "1",
      "--ro-bind",
      "/usr",
      "/usr",
      "--ro-bind",
      "/bin",
      "/bin",
      "--ro-bind-try",
      "/lib",
      "/lib",
      "--ro-bind-try",
      "/lib64",
      "/lib64",
      "--proc",
      "/proc",
      "--dev",
      "/dev",
      "--ro-bind",
      path,
      "/input",
      "--",
      "/usr/bin/prlimit",
      "--as=" + limit,
      "--",
      tool,
      ...input("/input"),
    ];
  }
  throw unavailable("This server has no decoder sandbox.");
}

export type Probe = (tool: Program, args: string[], consume?: (chunk: Buffer) => void) => Promise<string>;

function run(path: string, signal: AbortSignal): Probe {
  return async (tool, args, consume) => {
    if (signal.aborted) throw unavailable("Request cancelled or timed out.");
    const [program, ...argv] = command(path, tool, args);
    return new Promise<string>((resolve, reject) => {
      const child = spawn(program!, argv, { cwd: "/", env, stdio: ["ignore", "pipe", "pipe"], detached: true });
      let stopped = false;
      const stop = () => {
        stopped = true;
        if (child.pid && child.exitCode === null && child.signalCode === null) {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            /* exited */
          }
        }
      };
      signal.addEventListener("abort", stop, { once: true });
      // Darwin does not enforce RLIMIT_AS. Monitor resident bytes instead.
      const monitor =
        process.platform === "darwin" && child.pid
          ? setInterval(() => {
              execFile("/bin/ps", ["-o", "rss=", "-p", String(child.pid)], { env }, (_, rss) => {
                if (Number(rss) * 1024 > limit) stop();
              });
            }, 100)
          : undefined;
      let output = "",
        errors = "";
      child.stdout.on("data", (chunk: Buffer) => {
        if (consume) consume(chunk);
        else if (output.length + chunk.length > 65536) stop();
        else output += chunk.toString();
      });
      child.stderr.on("data", (chunk: Buffer) => {
        if (errors.length < 4096) errors += chunk.toString().slice(0, 4096);
      });
      child.once("error", () => reject(unavailable("Check the server sandbox and " + tool + ".")));
      child.once("close", (code, killed) => {
        if (monitor) clearInterval(monitor);
        signal.removeEventListener("abort", stop);
        if (
          stopped ||
          killed ||
          signal.aborted ||
          code === 75 ||
          code === 127 ||
          /sandbox-exec:|bwrap:|prlimit:|No such file or directory|cannot allocate memory|pthread_create\(\) failed|MemoryError|permission denied/i.test(
            errors,
          )
        )
          reject(unavailable("Check " + tool + " and the server resource limits."));
        else if (tool === "pdfinfo" && /Syntax Error:|Internal Error:/.test(errors))
          reject(invalid("The PDF has an invalid page structure."));
        else if (code === 0) resolve(output);
        else if (tool === "pdfinfo" && /password/i.test(errors)) reject(invalid("Export an unlocked PDF before saving."));
        else reject(invalid("Cannot read the declared file format. Export the file again and retry."));
      });
    });
  };
}

let active = 0;
export async function withInspection<T>(path: string, abort: AbortSignal | undefined, check: (probe: Probe) => Promise<T>) {
  if (active >= 2) throw unavailable("Both inspection slots are busy. Retry shortly.");
  active++;
  try {
    const timeout = AbortSignal.timeout(30000);
    const signal = abort ? AbortSignal.any([abort, timeout]) : timeout;
    if (signal.aborted) throw unavailable("Request cancelled.");
    return await check(run(await realpath(path), signal));
  } finally {
    active--;
  }
}
