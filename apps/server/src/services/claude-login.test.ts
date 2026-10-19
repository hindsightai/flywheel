import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createClaudeLoginService, parseSetupTokenOutput, type PtyChild } from "./claude-login";

const fixture = readFileSync(new URL("../test/fixtures/claude-setup-token.txt", import.meta.url), "utf8");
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
