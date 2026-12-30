import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import type { HarnessModel } from "@hindsightai/shared";
import { signalProcessGroup, spawnTarget } from "./spawn";

type Send = (request: object) => void;

/** Exchange only the adapter's metadata messages. The overall byte and time budgets cover every page. */
export function exchangeModelMetadata(input: {
  path: string; args: string[]; env: NodeJS.ProcessEnv; cwd: string; timeoutMs: number; error: string;
  start(send: Send): void;
  response(record: Record<string, unknown>, send: Send): HarnessModel[] | undefined;
}): Promise<HarnessModel[]> {
  const target = spawnTarget(input.path, input.args);
  return new Promise((resolve, reject) => {
    const child = spawn(target.command, target.args, {
      cwd: input.cwd, env: input.env, stdio: ["pipe", "pipe", "ignore"], detached: process.platform !== "win32",
      windowsVerbatimArguments: target.windowsVerbatimArguments,
    });
    const timer = setTimeout(() => finish(), input.timeoutMs);
    const decoder = new StringDecoder("utf8");
    let bytes = 0;
    let buffer = "";
    let done = false;
    function finish(result?: HarnessModel[]) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.stdin.destroy();
      if (process.platform !== "win32" && child.pid) signalProcessGroup(child.pid, "SIGKILL");
      else child.kill("SIGKILL");
      if (result) resolve(result);
      else reject(new Error(input.error));
    }
    const send: Send = request => { child.stdin.write(JSON.stringify(request) + "\n"); };
    child.once("error", () => finish());
    child.once("close", () => finish());
    child.stdin.on("error", () => finish());
    child.once("spawn", () => input.start(send));
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 2_000_000) return finish();
      buffer += decoder.write(chunk);
      try {
        let end: number;
        while (!done && (end = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, end).trim();
          buffer = buffer.slice(end + 1);
          if (!line) continue;
          const models = input.response(JSON.parse(line), send);
          if (models) finish(models);
        }
      } catch { finish(); }
    });
  });
}

export function advertisedModel(id: unknown, description: unknown): HarnessModel {
  if (typeof id !== "string" || !id || id.length > 80 || /[\s\p{C}]/u.test(id)) throw new Error("Invalid model ID");
  const detail = typeof description === "string" ? description.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, 200) : "";
  return { id, detail };
}
