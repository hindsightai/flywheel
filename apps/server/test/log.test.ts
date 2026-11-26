import { createLogger } from "../src/log";

function sink() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    log: (line: string) => out.push(line),
    error: (line: string) => err.push(line),
  };
}

describe("createLogger", () => {
  it("emits JSON with level, msg, time, and meta", () => {
    const s = sink();
    createLogger("debug", s).info("hello", { requestId: "r1" });
    expect(s.out).toHaveLength(1);
    const entry = JSON.parse(s.out[0] ?? "");
    expect(entry.level).toBe("info");
    expect(entry.msg).toBe("hello");
    expect(entry.requestId).toBe("r1");
    expect(typeof entry.time).toBe("string");
  });

  it("suppresses levels below the configured one", () => {
    const s = sink();
    const log = createLogger("warn", s);
    log.debug("nope");
    log.info("nope");
    log.warn("yep");
    expect(s.out).toEqual([]);
    expect(s.err).toHaveLength(1);
    expect(JSON.parse(s.err[0] ?? "").msg).toBe("yep");
  });

  it("writes debug and info to log, warn and error to error", () => {
    const s = sink();
    const log = createLogger("debug", s);
    log.debug("d");
    log.info("i");
    log.warn("w");
    log.error("e");
    expect(s.out.map((l) => JSON.parse(l).level)).toEqual(["debug", "info"]);
    expect(s.err.map((l) => JSON.parse(l).level)).toEqual(["warn", "error"]);
  });
});
