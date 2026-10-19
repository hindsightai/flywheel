import { createWriteStream, mkdirSync, type WriteStream } from "node:fs";
import { join } from "node:path";

/** One append-only log per child under `<instance>/logs/`, plus `supervisor.log`. Rotation is `update`'s job (P6 backups cover it). */
export class LogFiles {
  private readonly streams = new Map<string, WriteStream>();
  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  stream(name: string): WriteStream {
    let s = this.streams.get(name);
    if (!s) {
      s = createWriteStream(join(this.dir, `${name}.log`), { flags: "a" });
      this.streams.set(name, s);
    }
    return s;
  }
  path(name: string): string {
    return join(this.dir, `${name}.log`);
  }
  write(name: string, line: string): void {
    this.stream(name).write(`${new Date().toISOString()} ${line}\n`);
  }
  close(): void {
    for (const s of this.streams.values()) s.end();
    this.streams.clear();
  }
}
