import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { silentLog } from "../support/harness";
import { createHarnessDecider, harnessArgs, harnessPrompt, parseHarnessAnswer, type HarnessChoice, type HarnessProcess, type HarnessProcessResult } from "../../src/services/decide-harness";

const D1 = { companyId: "org", decision: "d1" as const, state: "A note of the person.", instructions: "Which kind is it?", options: ["setup", "lesson", "one-off", "rule"] };
const claude: HarnessChoice = { kind: "claude_local", command: "/bin/claude", model: "opus" };
const codex: HarnessChoice = { kind: "codex_local", command: "/bin/codex", model: "gpt-6-astra" };

/** The stdout of `claude -p --output-format json` with one reply. */
const claudeOut = (reply: string, isError = false) => JSON.stringify({ type: "result", subtype: "success", is_error: isError, result: reply });
/** The stdout of `codex exec --json` with one reply. */
const codexOut = (reply: string) =>
  [JSON.stringify({ type: "thread.started", thread_id: "t1" }), JSON.stringify({ type: "item.completed", item: { id: "i1", type: "agent_message", text: reply } }), JSON.stringify({ type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } })].join("\n");

/** A runner that keeps each process it gets and answers what the test says. No CLI starts. */
function fakeRunner(answer: (p: HarnessProcess) => Partial<HarnessProcessResult>) {
  const calls: HarnessProcess[] = [];
  const cwdExisted: boolean[] = [];
  const run = async (p: HarnessProcess): Promise<HarnessProcessResult> => {
    calls.push(p);
    cwdExisted.push(existsSync(p.cwd));
    return { exitCode: 0, stdout: "", timedOut: false, spawnError: null, ...answer(p) };
  };
  return { calls, cwdExisted, run };
}

const decider = (choice: HarnessChoice | null, run: (p: HarnessProcess) => Promise<HarnessProcessResult>) =>
  createHarnessDecider({ log: silentLog, harness: async () => choice, env: async () => ({ OPENAI_API_KEY: "org-key" }), run, timeoutMs: 1_000 });

describe("the answer of the harness", () => {
  it("reads a choice with its confidence, and a fenced object", () => {
    expect(parseHarnessAnswer('{"answer": "lesson", "confidence": 0.8}', D1.options)).toEqual({ answer: "lesson", confidence: 0.8 });
    expect(parseHarnessAnswer('```json\n{"answer": "rule", "confidence": 1}\n```', D1.options)).toEqual({ answer: "rule", confidence: 1 });
  });

  it("reads unsure", () => {
    expect(parseHarnessAnswer('{"unsure": true}', D1.options)).toEqual({ unsure: true });
  });

  it("refuses text around the object, an option that is not in the list, a confidence out of range, and other keys", () => {
    expect(parseHarnessAnswer('I choose {"answer": "lesson", "confidence": 0.8}', D1.options)).toBeNull();
    expect(parseHarnessAnswer('{"answer": "other", "confidence": 0.8}', D1.options)).toBeNull();
    expect(parseHarnessAnswer('{"answer": "Lesson", "confidence": 0.8}', D1.options)).toBeNull();
    expect(parseHarnessAnswer('{"answer": "lesson", "confidence": 1.5}', D1.options)).toBeNull();
    expect(parseHarnessAnswer('{"answer": "lesson"}', D1.options)).toBeNull();
    expect(parseHarnessAnswer('{"answer": "lesson", "confidence": 0.8, "why": "x"}', D1.options)).toBeNull();
    expect(parseHarnessAnswer('{"unsure": false}', D1.options)).toBeNull();
    expect(parseHarnessAnswer("lesson", D1.options)).toBeNull();
  });
});

describe("the command line of the harness", () => {
  it("runs Claude Code in print mode with no tools, no session, no MCP server and no user settings", () => {
    expect(harnessArgs(claude, "/tmp/x")).toEqual(["-p", "--output-format", "json", "--max-turns", "1", "--no-session-persistence", "--tools", "", "--permission-mode", "dontAsk", "--strict-mcp-config", "--setting-sources", "project", "--model", "opus"]);
  });

  it("runs Codex with no thread on disk, in a read-only sandbox, in the empty directory", () => {
    expect(harnessArgs(codex, "/tmp/x")).toEqual(["exec", "--json", "--skip-git-repo-check", "--ignore-user-config", "--ephemeral", "-s", "read-only", "-c", 'approval_policy="never"', "-C", "/tmp/x", "-m", "gpt-6-astra", "-"]);
  });

  it("puts the instructions, the options and the state in the prompt", () => {
    const prompt = harnessPrompt(D1);
    expect(prompt).toContain("Which kind is it?");
    expect(prompt).toContain(JSON.stringify(D1.options));
    expect(prompt).toContain("A note of the person.");
  });
});

describe("the harness decider", () => {
  it("runs the CLI once in an empty directory that it removes, and reads a Claude Code answer", async () => {
    const runner = fakeRunner(() => ({ stdout: claudeOut('{"answer": "lesson", "confidence": 0.9}') }));
    expect(await decider(claude, runner.run).ask(D1)).toEqual({ backend: "claude_local", answer: { answer: "lesson", confidence: 0.9 } });
    expect(runner.calls).toHaveLength(1);
    const [call] = runner.calls;
    expect(call!.command).toBe("/bin/claude");
    expect(call!.stdin).toBe(harnessPrompt(D1));
    expect(call!.timeoutMs).toBe(1_000);
    expect(call!.env.OPENAI_API_KEY).toBe("org-key");
    expect(runner.cwdExisted).toEqual([true]);
    expect(existsSync(call!.cwd)).toBe(false);
  });

  it("reads a Codex answer", async () => {
    const runner = fakeRunner(() => ({ stdout: codexOut('{"answer": "rule", "confidence": 0.7}') }));
    expect(await decider(codex, runner.run).ask(D1)).toEqual({ backend: "codex_local", answer: { answer: "rule", confidence: 0.7 } });
    expect(runner.calls[0]!.abortSignalName).toBe("SIGINT");
  });

  it("gives unsure as unsure", async () => {
    const runner = fakeRunner(() => ({ stdout: claudeOut('{"unsure": true}') }));
    expect(await decider(claude, runner.run).ask(D1)).toEqual({ backend: "claude_local", answer: { unsure: true } });
  });

  it("gives no answer for an answer out of shape, a run with an error, a timeout, an exit that is not 0 and a spawn fault", async () => {
    const cases: Partial<HarnessProcessResult>[] = [
      { stdout: claudeOut("lesson") },
      { stdout: claudeOut('{"answer": "lesson", "confidence": 0.9}', true) },
      { stdout: "not json" },
      { timedOut: true, exitCode: null },
      { exitCode: 1, stdout: claudeOut('{"answer": "lesson", "confidence": 0.9}') },
      { exitCode: null, spawnError: "spawn /bin/claude ENOENT" },
    ];
    for (const result of cases) {
      const runner = fakeRunner(() => result);
      expect(await decider(claude, runner.run).ask(D1)).toEqual({ backend: "claude_local", answer: null });
    }
  });

  it("runs nothing when the instance has no harness that can decide", async () => {
    const runner = fakeRunner(() => ({}));
    expect(await decider(null, runner.run).ask(D1)).toEqual({ backend: null, answer: null });
    expect(runner.calls).toHaveLength(0);
  });

  it("runs at most two decisions at one time", async () => {
    let running = 0;
    let most = 0;
    const run = async (): Promise<HarnessProcessResult> => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 20));
      running -= 1;
      return { exitCode: 0, stdout: claudeOut('{"answer": "lesson", "confidence": 0.9}'), timedOut: false, spawnError: null };
    };
    const d = decider(claude, run);
    const answers = await Promise.all([d.ask(D1), d.ask(D1), d.ask(D1), d.ask(D1), d.ask(D1)]);
    expect(answers.every((a) => a.answer !== null)).toBe(true);
    expect(most).toBe(2);
  });
});
