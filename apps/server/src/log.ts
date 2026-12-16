import type { Config } from "./config";

export interface Logger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

type Level = Config["logLevel"];

const RANK: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * One line of JSON per event so the operator can grep and a log shipper can parse.
 * Levels below the configured one are dropped, which is what FLYWHEEL_LOG_LEVEL buys you.
 */
export function createLogger(level: Level, sink: Pick<Console, "log" | "error"> = console): Logger {
  const min = RANK[level];
  const emit =
    (at: Level, write: (line: string) => void) =>
    (msg: string, meta?: Record<string, unknown>) => {
      if (RANK[at] < min) return;
      write(JSON.stringify({ level: at, msg, time: new Date().toISOString(), ...meta }));
    };
  const out = (line: string) => sink.log(line);
  const err = (line: string) => sink.error(line);
  return {
    debug: emit("debug", out),
    info: emit("info", out),
    warn: emit("warn", err),
    error: emit("error", err),
  };
}
