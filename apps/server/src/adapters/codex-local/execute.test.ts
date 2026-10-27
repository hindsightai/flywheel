import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeContext } from "../test-support";
import { billingOf, createCodexLocalAdapter } from "./index";

const fakeCodex = fileURLToPath(new URL("./__fixtures__/fake-codex.mjs", import.meta.url));
const crashedFixture = fileURLToPath(new URL("./__fixtures__/crashed.jsonl", import.meta.url));

describe("codex_local execute", () => {
  it("runs `exec --json` with the prompt on stdin, passes the MCP overrides and HOS env, announces the thread, and reports usage", async () => {
    const record = join(mkdtempSync(join(tmpdir(), "fake-codex-")), "record.json");
    const ctx = makeContext({ prompt: "Write the hook", systemPrompt: "You are Wren.", config: { command: fakeCodex }, env: { FAKE_CODEX_RECORD: record } });
    const r = await createCodexLocalAdapter().execute(ctx);
    expect(r).toMatchObject({ exitCode: 0, failureCode: null, sessionId: "01a153c1-ec55-7c11-a90e-fb0eda657b1c", costCents: null, summary: "Posted the hook as a comment.", usage: { inputTokens: 1200, outputTokens: 80, cachedInputTokens: 300 }, result: { resumeAttempted: false, resumeFallback: false } });
    const seen = JSON.parse(readFileSync(record, "utf8")) as { argv: string[]; stdin: string; env: Record<string, string> };
    expect(seen.argv.slice(0, 3)).toEqual(["exec", "--json", "--skip-git-repo-check"]);
    expect(seen.argv.at(-1)).toBe("-");
    // The run's variables are forwarded by name from the child env; their values (the per-run key) never reach argv.
    expect(seen.argv).toContain(`mcp_servers.hindsight_os.env_vars=[${Object.keys(ctx.env).map((k) => JSON.stringify(k)).join(",")}]`);
    expect(seen.argv.join(" ")).not.toContain(ctx.env.HOS_API_KEY);
    expect(seen.stdin).toBe("You are Wren.\n\nWrite the hook");
    expect(seen.env.HOS_RUN_ID).toBe(ctx.runId);
    expect(seen.env.HOS_API_KEY).toBe(ctx.env.HOS_API_KEY);
    expect(ctx.sessions).toEqual([{ sessionId: "01a153c1-ec55-7c11-a90e-fb0eda657b1c", model: null }]);
    expect(ctx.events.map((e) => e.kind)).toEqual(["system", "tool_use", "tool_result", "tool_use", "tool_result", "assistant", "usage"]);
  });
  it("a non-zero exit after thread.started with no terminal event is a harness crash", async () => {
    const ctx = makeContext({ config: { command: fakeCodex }, env: { FAKE_CODEX_FIXTURE: crashedFixture, FAKE_CODEX_EXIT: "1" } });
    const r = await createCodexLocalAdapter().execute(ctx);
    expect(r).toMatchObject({ exitCode: 1, failureCode: "adapter_failed", failureMessage: "codex exited before completing the turn", sessionId: "01a153c1-ec55-7c11-a90e-fb0eda657b1c" });
  });
  it("a thread codex no longer has (resume exits 1 with stderr only) is retried once fresh, with the charter, and tagged resumeFallback", async () => {
    const record = join(mkdtempSync(join(tmpdir(), "fake-codex-")), "record.json");
    const ctx = makeContext({ systemPrompt: "You are Wren.", prompt: "Write the hook", config: { command: fakeCodex }, session: { id: "thr_gone", cwd: null }, env: { FAKE_CODEX_RECORD: record, FAKE_CODEX_STALE_RESUME: "1" } });
    const r = await createCodexLocalAdapter().execute(ctx);
    expect(r).toMatchObject({ exitCode: 0, failureCode: null, sessionId: "01a153c1-ec55-7c11-a90e-fb0eda657b1c", result: { resumeAttempted: true, resumeFallback: true } });
    const seen = JSON.parse(readFileSync(record, "utf8")) as { argv: string[]; stdin: string };
    expect(seen.argv).not.toContain("resume");
    expect(seen.stdin).toBe("You are Wren.\n\nWrite the hook"); // the fresh thread gets the charter again
    expect(ctx.logs.stderr.join("")).toContain("No session found");
    expect(ctx.pids).toHaveLength(2);
  });
  it("a session recorded in another cwd is not resumed, and the charter leads that fresh prompt", async () => {
    const record = join(mkdtempSync(join(tmpdir(), "fake-codex-")), "record.json");
    const ctx = makeContext({ systemPrompt: "You are Wren.", prompt: "Write the hook", config: { command: fakeCodex, cwd: process.cwd() }, session: { id: "thr_1", cwd: "/somewhere/else" }, env: { FAKE_CODEX_RECORD: record } });
    const r = await createCodexLocalAdapter().execute(ctx);
    expect(r).toMatchObject({ failureCode: null, result: { resumeAttempted: false, resumeFallback: false } });
    const seen = JSON.parse(readFileSync(record, "utf8")) as { argv: string[]; stdin: string };
    expect(seen.argv).not.toContain("resume");
    expect(seen.stdin).toBe("You are Wren.\n\nWrite the hook");
  });
  /**
   * The login method decides whether the run costs money, and the CLI is the only source. `codex login status`
   * reads process.env, so these tests set the fake CLI's answer there and put it back after.
   */
  const withEnv = async <T>(vars: Record<string, string>, run: () => Promise<T>): Promise<T> => {
    const before: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(vars)) {
      before[key] = process.env[key];
      process.env[key] = value;
    }
    try {
      return await run();
    } finally {
      for (const [key, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  };

  it("asks the CLI how it is signed in, so a ChatGPT login books the run as a subscription", async () => {
    const ctx = makeContext({ config: { command: fakeCodex } });
    const r = await createCodexLocalAdapter().execute(ctx);
    expect(r.usage).toMatchObject({ billing: "subscription" });
  });

  it("reports an API key login as a run the provider bills per token", async () => {
    const ctx = makeContext({ config: { command: fakeCodex } });
    const r = await withEnv({ FAKE_CODEX_LOGIN: "an API key" }, () => createCodexLocalAdapter().execute(ctx));
    expect(r.usage).toMatchObject({ billing: "api" });
  });

  /** A method nobody recognises, and a check that failed, both mean the same thing: we do not know who pays. */
  it("leaves the billing null when the login names a method this adapter does not know", async () => {
    const ctx = makeContext({ config: { command: fakeCodex } });
    const r = await withEnv({ FAKE_CODEX_LOGIN: "a device code" }, () => createCodexLocalAdapter().execute(ctx));
    expect(r.usage).toMatchObject({ billing: null });
  });

  it("leaves the billing null when the login check fails", async () => {
    const ctx = makeContext({ config: { command: fakeCodex } });
    const r = await withEnv({ FAKE_CODEX_LOGIN: "none" }, () => createCodexLocalAdapter().execute(ctx));
    expect(r.usage).toMatchObject({ billing: null });
  });

  /** One extra process per run is the price of this answer. The stale-session retry must not double it. */
  it("asks the login once, even when a stale thread forces a second spawn", async () => {
    const count = join(mkdtempSync(join(tmpdir(), "fake-codex-")), "logins");
    const ctx = makeContext({ config: { command: fakeCodex }, session: { id: "thr_gone", cwd: null }, env: { FAKE_CODEX_STALE_RESUME: "1" } });
    const r = await withEnv({ FAKE_CODEX_LOGIN_COUNT: count }, () => createCodexLocalAdapter().execute(ctx));
    expect(r).toMatchObject({ failureCode: null, result: { resumeFallback: true } });
    expect(ctx.pids).toHaveLength(2);
    expect(readFileSync(count, "utf8")).toBe("1");
  });

  it("an abort mid-replay is cancelled", async () => {
    const controller = new AbortController();
    const ctx = makeContext({ config: { command: fakeCodex }, env: { FAKE_CODEX_DELAY_MS: "200" }, signal: controller.signal });
    setTimeout(() => controller.abort(), 300);
    const r = await createCodexLocalAdapter().execute(ctx);
    expect(r.failureCode).toBe("cancelled");
  });
});

/**
 * `codexLoginStatus` puts the method in `account`, and `detail` is null whenever the machine is signed in. Reading
 * `detail` would report nothing for every healthy run, so this reads `account`.
 */
describe("codex_local billing", () => {
  it("reads the method out of the account line, whatever its case", () => {
    expect(billingOf("ChatGPT")).toBe("subscription");
    expect(billingOf("chatgpt")).toBe("subscription");
    expect(billingOf("an API key")).toBe("api");
    expect(billingOf("an api key")).toBe("api");
  });
  it("answers null for no account and for a method it does not know", () => {
    expect(billingOf(null)).toBeNull();
    expect(billingOf("a device code")).toBeNull();
  });
});

/**
 * Detection asks the CLI whether it is signed in. It used to answer by sending a real turn to the model: measured on
 * a real machine, 3.3 seconds and 14,211 input tokens, every time, and the wizard detects twice across two adapters.
 * That is the blank "Connect a model" card an operator sat in front of, and it is quota spent before their CEO had
 * done anything. The Test setup button still sends a real turn; that is the operator asking whether a run works.
 */
describe("codex_local detect", () => {
  /**
   * A `codex` on PATH that answers `--version` and `login status` itself, as the real one does, and leaves `reached`
   * behind if anything gets past them to the CLI proper.
   */
  function install(login: { exit?: number; out?: string; delayMs?: number } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "codex-bin-"));
    const reached = join(dir, "cli-was-started");
    const sleep = login.delayMs ? `sleep ${login.delayMs / 1000}\n` : "";
    const out = login.out ?? "Logged in using ChatGPT";
    const bin = join(dir, "codex");
    writeFileSync(
      bin,
      `#!/bin/sh\n` +
        `if [ "$1" = "--version" ]; then echo "codex-cli 9.9.9"; exit 0; fi\n` +
        // To stderr, because that is where codex 0.145 writes it. A fixture that used stdout would have hidden a
        // real bug: a version of the adapter that read stdout alone called a signed-in machine signed out.
        `if [ "$1" = "login" ]; then ${sleep}printf '%s' ${JSON.stringify(out)} 1>&2; exit ${login.exit ?? 0}; fi\n` +
        `: > ${JSON.stringify(reached)}\n` +
        `exit 0\n`,
    );
    chmodSync(bin, 0o755);
    return { dir, bin, reached };
  }

  /**
   * `dir` first, then the system directories, because the fixture script uses `sleep`. A PATH of only `dir` made the
   * script fail on a missing `sleep` and still answer, which is how the stderr noise below was found.
   */
  const withPath = async <T>(dir: string, run: () => Promise<T>, system = true): Promise<T> => {
    const before = process.env.PATH;
    process.env.PATH = system ? `${dir}:/usr/bin:/bin` : dir;
    try {
      return await run();
    } finally {
      process.env.PATH = before;
    }
  };

  it("reads the sign-in from the CLI, names the method, and sends nothing to a model", async () => {
    const { dir, bin, reached } = install();
    const d = await withPath(dir, () => createCodexLocalAdapter({ probeTimeoutMs: 5_000 }).detect());
    expect(d).toEqual({ status: "ready", path: bin, version: "codex-cli 9.9.9", account: "ChatGPT", detail: null });
    expect(existsSync(reached)).toBe(false);
    // The account is one clean word, not whatever else happened to be on the stream.
    expect(d.account).not.toMatch(/\n|\//);
  });

  it("is needs_login with the CLI's own words when it is not signed in", async () => {
    // No backticks in this message: it is interpolated into a shell script, where they would be run rather than printed.
    const { dir, bin } = install({ exit: 1, out: "Not logged in. Run codex login." });
    const d = await withPath(dir, () => createCodexLocalAdapter({ probeTimeoutMs: 5_000 }).detect());
    expect(d).toMatchObject({ status: "needs_login", path: bin, account: null });
    expect(d.detail).toContain("Not logged in");
  });

  it("is unknown, never needs_login, when the check does not answer in time", async () => {
    const { dir } = install({ delayMs: 2000 });
    const d = await withPath(dir, () => createCodexLocalAdapter({ probeTimeoutMs: 300 }).detect());
    // Guessing "not signed in" would send the operator to fix something that may not be broken.
    expect(d.status).toBe("unknown");
    expect(d.detailCode).toBe("probe_timeout");
  });

  it("is missing when there is no codex on PATH", async () => {
    const d = await withPath(mkdtempSync(join(tmpdir(), "empty-bin-")), () => createCodexLocalAdapter({}).detect(), false);
    expect(d).toEqual({ status: "missing", path: null, version: null, account: null, detail: null });
  });
});
