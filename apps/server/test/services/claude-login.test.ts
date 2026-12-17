import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createClaudeLoginService, parseSetupTokenOutput, type PtyChild } from "../../src/services/claude-login";

const fixture = readFileSync(new URL("../support/fixtures/claude-setup-token.txt", import.meta.url), "utf8");
const COMPANY = "11111111-1111-7111-8111-111111111111";
const OTHER_ID = "11111111-1111-7111-8111-111111111112";

describe("parseSetupTokenOutput", () => {
  it("finds the sign-in URL, the paste prompt, and the token in the characterized transcript", () => {
    const parsed = parseSetupTokenOutput(fixture);
    expect(parsed.url).toMatch(/^https:\/\/claude\.(ai|com)\/(cai\/)?oauth\/authorize\?/);
    expect(parsed.promptSeen).toBe(true);
    expect(parsed.token).toBe("sk-ant-oat01-REDACTED");
  });
  it("finds the token in the success line and reads through Ink's redraws", () => {
    expect(parseSetupTokenOutput("x\nexport CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-abc_DEF-123\n").token).toBe("sk-ant-oat01-abc_DEF-123");
    expect(parseSetupTokenOutput("\u001b[2K\rPaste code here if prompted > ").promptSeen).toBe(true);
  });
  it("ignores an unrelated URL", () => {
    expect(parseSetupTokenOutput("see https://docs.anthropic.com/x").url).toBeNull();
  });
});

class FakePty extends EventEmitter implements PtyChild {
  written: string[] = [];
  killed = false;
  write(s: string) {
    this.written.push(s);
  }
  kill() {
    this.killed = true;
    this.emit("exit", 0);
  }
}

describe("claude login service", () => {
  /**
   * Killing the terminal after reading the token used to race the vault write it had just started. The kill makes the
   * child exit, the exit handler saw a session that was still live, and it wrote "Claude Code ended the sign-in
   * without a token" over a sign-in whose token was on its way to the vault. Whether the operator saw a failure
   * depended on which settled first, and on a slow write they saw one for a sign-in that had actually worked.
   *
   * Here the vault write is held open, which is the state the operator is really in while it happens. The session
   * must say it is still completing, never that it failed, and the store alone decides how it ends.
   */
  it("does not report a failure while the token it captured is still being stored", async () => {
    const pty = new FakePty();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const stored: string[] = [];
    const svc = createClaudeLoginService({
      spawnPty: () => pty,
      settleMs: 0,
      storeToken: async (companyId, token) => {
        await held;
        stored.push(`${companyId}:${token}`);
      },
    });

    const started = await svc.start({ companyId: COMPANY });
    pty.emit("data", "https://claude.ai/oauth/authorize?client_id=x\nPaste code here if prompted > ");
    await svc.submitCode(started.id, "abcdefghij");
    pty.emit("data", "Success! Use this token by setting: export CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-tok\n");

    // The kill has already happened and its exit has already been emitted; the write has not finished.
    expect(pty.killed).toBe(true);
    const during = svc.get(started.id);
    expect(during?.status).toBe("completing");
    expect(during?.error).toBeNull();

    release();
    await new Promise((r) => setImmediate(r));
    expect(svc.get(started.id)).toMatchObject({ status: "completed", error: null });
    expect(stored).toEqual([`${COMPANY}:sk-ant-oat01-tok`]);
  });

  /** The other half: when the store is the thing that fails, that failure is the one the operator is told about. */
  it("reports the vault's own failure, not the terminal's exit", async () => {
    const pty = new FakePty();
    const svc = createClaudeLoginService({
      spawnPty: () => pty,
      settleMs: 0,
      storeToken: async () => {
        throw new Error("the vault is locked");
      },
    });
    const started = await svc.start({ companyId: COMPANY });
    pty.emit("data", "https://claude.ai/oauth/authorize?client_id=x\nPaste code here if prompted > ");
    await svc.submitCode(started.id, "abcdefghij");
    pty.emit("data", "Success! Use this token by setting: export CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-tok\n");
    await new Promise((r) => setImmediate(r));
    const view = svc.get(started.id);
    expect(view?.status).toBe("failed");
    expect(view?.error).toContain("the vault is locked");
    expect(view?.error).not.toContain("exited");
  });

  it("runs start → url → code → token, stores the secret, and reports completed", async () => {
    const pty = new FakePty();
    const stored: string[] = [];
    const svc = createClaudeLoginService({
      spawnPty: () => pty,
      settleMs: 0,
      storeToken: async (companyId, token) => {
        stored.push(`${companyId}:${token}`);
      },
    });
    const session = await svc.start({ companyId: COMPANY });
    expect(session.status).toBe("starting");
    pty.emit("data", "Opening browser…\nhttps://claude.ai/oauth/authorize?client_id=x&code=true\nPaste code here if prompted > ");
    expect(svc.get(session.id)).toMatchObject({ status: "waiting_for_code", url: "https://claude.ai/oauth/authorize?client_id=x&code=true" });
    await svc.submitCode(session.id, "abc#defghij");
    expect(pty.written).toEqual(["abc#defghij", "\r"]);
    expect(svc.get(session.id)?.status).toBe("completing");
    pty.emit("data", "Success! Use this token by setting: export CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-tok\n");
    await new Promise((r) => setTimeout(r, 0));
    expect(svc.get(session.id)).toMatchObject({ status: "completed", url: null, error: null });
    expect(stored).toEqual([`${COMPANY}:sk-ant-oat01-tok`]);
    expect(pty.killed).toBe(true);
  });

  it("fails the session when the child exits before a token, with no token or URL in the error", async () => {
    const pty = new FakePty();
    const svc = createClaudeLoginService({ spawnPty: () => pty, settleMs: 0, storeToken: async () => {} });
    const session = await svc.start({ companyId: COMPANY });
    pty.emit("data", "https://claude.ai/oauth/authorize?client_id=x\nPaste code here if prompted > ");
    pty.emit("exit", 1);
    expect(svc.get(session.id)).toMatchObject({ status: "failed", url: null });
    expect(svc.get(session.id)?.error).not.toContain("client_id");
  });

  it("reports a storage failure without quoting the token", async () => {
    const pty = new FakePty();
    const svc = createClaudeLoginService({
      spawnPty: () => pty,
      settleMs: 0,
      storeToken: async () => {
        throw new Error("Secrets are not configured on this instance");
      },
    });
    const session = await svc.start({ companyId: COMPANY });
    pty.emit("data", "export CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-tok\n");
    await new Promise((r) => setTimeout(r, 0));
    expect(svc.get(session.id)?.status).toBe("failed");
    expect(svc.get(session.id)?.error).toBe("Could not store the sign-in: Secrets are not configured on this instance");
  });

  it("allows one active session at a time, cancel kills the child, and an unknown id is not found", async () => {
    const pty = new FakePty();
    const svc = createClaudeLoginService({ spawnPty: () => pty, settleMs: 0, storeToken: async () => {} });
    const s = await svc.start({ companyId: COMPANY });
    await expect(svc.start({ companyId: COMPANY })).rejects.toThrow(/already/);
    svc.cancel(s.id);
    expect(svc.get(s.id)?.status).toBe("cancelled");
    expect(pty.killed).toBe(true);
    expect(() => svc.cancel(OTHER_ID)).toThrow(/not found/i);
    await expect(svc.submitCode(OTHER_ID, "abcdefghij")).rejects.toThrow(/not found/i);
    // The cancelled one is finished, so a new sign-in may start.
    await expect(svc.start({ companyId: COMPANY })).resolves.toMatchObject({ status: "starting" });
  });
});
