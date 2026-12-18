import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { appendFileSync, closeSync, existsSync, openSync, readFileSync } from "node:fs";
import { mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { InstancePaths } from "./home";

export const PG0_RELEASE = "v0.18.1";
const digests: Record<string, string> = {
  "pg0-darwin-aarch64": "c0d933ff67a53132f94a3bf9eca796111adfb6c1bb3c11251ff35469b2305003",
  "pg0-darwin-x86_64": "4ca5a99a6251a281dbb2b625d798f2ce29b5468a308de24dcac054df04f1b036",
  "pg0-linux-aarch64-gnu": "2feddcd4f38860af1729c9aeaf9acf67e794c91e9d32712e60366dc90a320b18",
  "pg0-linux-aarch64-musl": "4142dc137a9a9e4978fef3db7d649088e76282ba399f55f0737d6097becdb965",
  "pg0-linux-x86_64-gnu": "bdcad70fc450c1c09157fa019a7f0a80279dc17c0a4ef2423b30108865e202d8",
  "pg0-linux-x86_64-musl": "c9179176bdb2c976f3a35b7142abbff987efb6c88de7ab107af812f4ee54393a",
  "pg0-windows-x86_64.exe": "a31cdd3eeaeb6a877b06aa264b304d3074dc93e352ae49a3bd1b01ab04b60510",
};

export function pg0Asset(platform = process.platform, arch = process.arch): string | null {
  const cpu = arch === "arm64" ? "aarch64" : arch === "x64" ? "x86_64" : null;
  if (!cpu) return null;
  if (platform === "win32") return arch === "x64" ? "pg0-windows-x86_64.exe" : null;
  if (platform === "darwin") return `pg0-darwin-${cpu}`;
  if (platform !== "linux") return null;
  const { header } = process.report.getReport() as { header: { glibcVersionRuntime?: string } };
  return `pg0-linux-${cpu}-${header.glibcVersionRuntime ? "gnu" : "musl"}`;
}

async function executable(paths: InstancePaths): Promise<string> {
  const asset = pg0Asset();
  if (!asset) throw new Error(`pg0 is unavailable on ${process.platform}/${process.arch}`);
  const file = join(paths.bin, `${PG0_RELEASE}-${asset}`);
  if (existsSync(file)) return file;
  const response = await fetch(`https://github.com/hindsightai/pg0/releases/download/${PG0_RELEASE}/${asset}`, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`Could not download ${asset} (${response.status})`);
  const data = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(data).digest("hex") !== digests[asset]) throw new Error(`Invalid checksum for ${asset}`);
  await mkdir(paths.bin, { recursive: true });
  const temp = file + "." + randomUUID();
  try {
    await writeFile(temp, data, { mode: 0o755 });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
  return file;
}

export class Pg0Cluster {
  private starting?: Promise<{ initialised: boolean }>;
  private running = false;
  constructor(private readonly paths: InstancePaths, private readonly port: number) {}

  /**
   * Runs one pg0 command and waits for pg0 itself to exit. `pg0 start` leaves Postgres running, and on Windows Postgres
   * inherits pg0's output handles. A wait for that output to close would last until the timeout, so pg0 writes to a
   * file instead of a pipe, and the wait ends with pg0's exit.
   */
  private async run(args: string[]) {
    const state = join(this.paths.root, "pg0");
    await mkdir(state, { recursive: true, mode: 0o700 });
    const file = await executable(this.paths);
    const outputFile = join(state, `${args[0]}.log`);
    const output = openSync(outputFile, "w", 0o600);
    let code: number;
    try {
      code = await new Promise<number>((resolve) => {
        const child = spawn(file, args, {
          env: { ...process.env, LC_ALL: "C", PG0_HOME: state, PG0_INSTALLATION_DIR: join(state, "installation"), PG0_PASSWORD: "flywheel" },
          stdio: ["ignore", output, output],
          windowsHide: true,
        });
        const timer = setTimeout(() => child.kill(), 600_000);
        child.on("error", (error) => {
          clearTimeout(timer);
          appendFileSync(outputFile, error.message);
          resolve(127);
        });
        child.on("exit", (exitCode, signal) => {
          clearTimeout(timer);
          resolve(exitCode ?? (signal ? 124 : 1));
        });
      });
    } finally {
      closeSync(output);
    }
    if (code !== 0) throw new Error(`pg0 ${args[0]} failed (${code}): ${readFileSync(outputFile, "utf8").trim()}`);
  }

  start() {
    this.starting = this.launch();
    return this.starting;
  }

  // The supervisor can be killed before it stops its detached pg0 server.
  async stopLeftover() {
    const metadata = join(this.paths.root, "pg0", "instances", "default", "instance.json");
    if (existsSync(join(this.paths.postgres, "postmaster.pid")) && existsSync(metadata)) {
      const instance = JSON.parse(await readFile(metadata, "utf8")) as { data_dir: string };
      if (await realpath(instance.data_dir) !== await realpath(this.paths.postgres)) {
        throw new Error("pg0 records a different data directory for this instance. Check the instance configuration before restarting.");
      }
      await this.run(["stop"]);
    }
  }

  private async launch() {
    const initialised = !existsSync(join(this.paths.postgres, "PG_VERSION"));
    await this.stopLeftover();
    await this.run(["start", "--port", String(this.port), "--data-dir", this.paths.postgres,
      "--username", "flywheel", "--database", "flywheel", "-c", "listen_addresses=127.0.0.1"]);
    this.running = true;
    return { initialised };
  }

  async stop() {
    await this.starting?.catch(() => undefined);
    if (this.running) {
      await this.run(["stop"]);
      this.running = false;
    }
  }
}
