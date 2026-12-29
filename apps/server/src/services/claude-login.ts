import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { EventEmitter } from "node:events";
import { EventEmitter as NodeEventEmitter } from "node:events";
import type { ClaudeLoginSession, ClaudeLoginStatus } from "@hindsightai/shared";
import { ConflictError, NotFoundError } from "../errors";

/** A pseudo-terminal child: `data` events carry the terminal stream, `exit` the code; write() sends keystrokes. */
export interface PtyChild extends EventEmitter {
  write(input: string): void;
  kill(): void;
}

export interface ClaudeLoginDeps {
  spawnPty: () => PtyChild;
  storeToken: (companyId: string, token: string) => Promise<void>;
  /** Pause between the code and the Return key so the CLI's paste handling settles (150 ms on the real CLI). */
  settleMs?: number;
}

// Ink prints the URL as a terminal link: the full address, BEL, then a copy cut at the terminal's width. The match
// ends at the first control character, so it keeps only the full address. Built from character codes because a
// control character in a regular-expression literal is what `no-control-regex` forbids.
const CONTROL = `${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}`;
const URL_RE = new RegExp(`https://claude\\.(?:ai|com)/(?:cai/)?oauth/authorize\\?[^\\s"'<>${CONTROL}]+`);
const PROMPT_RE = /paste\s+code\s+here/i;
// Older Claude Code printed the token in the export line.
const TOKEN_RE = /CLAUDE_CODE_OAUTH_TOKEN=([A-Za-z0-9_\-.]+)/;
// Claude Code 2.1.218 prints the token on its own under this heading, and `<token>` in the export line. Ink wraps
// the token at the terminal's width. The match ends at "Store this token", so it never takes half of a token.
const WRAPPED_TOKEN_RE = /Your OAuth token[^:\n]*:\s*(sk-ant-[A-Za-z0-9_\-.\s]+?)\s*Store\s+this\s+token/i;
const ESC = String.fromCharCode(27);
// Ink writes no space between words. It moves the cursor to the next word's column (`ESC [ n G`) or forward
// (`ESC [ n C`). Each move becomes a space, so "Paste code here" keeps its words.
const CURSOR_MOVE_RE = new RegExp(`${ESC}\\[[0-9]*[GC]`, "g");
// Ink redraws with ANSI escapes and carriage returns; strip them before matching.
const ANSI_RE = new RegExp(`${ESC}\\[[0-9;?]*[A-Za-z]`, "g");

export function parseSetupTokenOutput(text: string): { url: string | null; promptSeen: boolean; token: string | null } {
  const clean = text.replace(CURSOR_MOVE_RE, " ").replace(ANSI_RE, "").replace(/\r/g, "\n");
  const token = clean.match(WRAPPED_TOKEN_RE)?.[1]?.replace(/\s+/g, "") ?? clean.match(TOKEN_RE)?.[1] ?? null;
  return { url: clean.match(URL_RE)?.[0] ?? null, promptSeen: PROMPT_RE.test(clean), token };
}

/**
 * Windows has no `script`, and the Claude Code CLI prints nothing when it has no terminal to draw on. Claude Code
 * 2.1.346 on macOS printed zero bytes with pipes and 1397 bytes under `script`. The command takes no options, so
 * no argument can skip the terminal. This repo has no pseudo-terminal library either, so Windows cannot sign in.
 */
const WINDOWS_NO_SCRIPT =
  "Claude Code sign-in from the web app needs a terminal. Windows has no `script` command. Run `claude auth login` in a terminal on this computer, then check again.";

/**
 * The real PTY: `script` lends `claude setup-token` a terminal without a native module.
 * macOS: /usr/bin/script -q /dev/null claude setup-token · Linux (util-linux): script -qfc "claude setup-token" /dev/null
 */
export function spawnSetupTokenPty(): PtyChild {
  if (process.platform === "win32") throw new Error(WINDOWS_NO_SCRIPT);
  const args = process.platform === "darwin" ? ["-q", "/dev/null", "claude", "setup-token"] : ["-qfc", "claude setup-token", "/dev/null"];
  const child = spawn("script", args, { env: { ...process.env, TERM: "xterm-256color", NO_COLOR: "1" }, stdio: ["pipe", "pipe", "pipe"] });
  const emitter = new NodeEventEmitter() as PtyChild;
  child.stdout.on("data", (b: Buffer) => emitter.emit("data", b.toString("utf8")));
  child.stderr.on("data", (b: Buffer) => emitter.emit("data", b.toString("utf8")));
  child.once("error", (err: Error) => emitter.emit("error", err));
  child.once("exit", (code) => emitter.emit("exit", code ?? 1));
  emitter.write = (input) => void child.stdin.write(input);
  emitter.kill = () => void child.kill("SIGKILL");
  return emitter;
}

interface Session {
  view: ClaudeLoginSession;
  companyId: string;
  /** Null when the session ended before a child started, as it does on a platform with no way to give a terminal. */
  pty: PtyChild | null;
  buffer: string;
  /**
   * The token has been read out of the stream and is on its way to the vault, so the terminal is being killed on
   * purpose and the exit that follows is expected. Without this the kill below raced its own store: the exit handler
   * saw a still-live session and wrote "Claude Code exited before the sign-in finished", and the store's own result
   * landed afterwards, if it landed first at all. The operator could be told a sign-in failed whose token was
   * already safely stored. What decides the outcome now is the store, and nothing else.
   */
  capturing: boolean;
}
const LIVE: readonly ClaudeLoginStatus[] = ["starting", "waiting_for_code", "completing"];

/**
 * One sign-in at a time, in memory. Nothing it sees is persisted except the token, which goes straight into the
 * company's secrets; the session view never carries the token, and a failure message never quotes the stream.
 */
export function createClaudeLoginService(deps: ClaudeLoginDeps) {
  const sessions = new Map<string, Session>();
  const settleMs = deps.settleMs ?? 150;
  const MAX_BUFFER = 64 * 1024;

  const active = () => [...sessions.values()].find((s) => LIVE.includes(s.view.status));

  function finish(s: Session, status: ClaudeLoginStatus, error: string | null = null) {
    s.view = { ...s.view, status, url: null, error };
    s.buffer = "";
    setTimeout(() => sessions.delete(s.view.id), 10 * 60 * 1000).unref();
  }

  return {
    async start(input: { companyId: string }): Promise<ClaudeLoginSession> {
      if (active()) throw new ConflictError("A Claude Code sign-in is already in progress", { field: "session" });
      const s: Session = { view: { id: randomUUID(), status: "starting", url: null, error: null }, companyId: input.companyId, pty: null, buffer: "", capturing: false };
      sessions.set(s.view.id, s);
      let pty: PtyChild;
      try {
        pty = deps.spawnPty();
        s.pty = pty;
      } catch (err) {
        // The factory could not start a child. Windows reaches this branch: it has no `script`. The session keeps
        // the reason, so the settings page shows it above the Sign in button.
        finish(s, "failed", err instanceof Error ? err.message : "unknown error");
        return s.view;
      }
      pty.on("data", (chunk: string) => {
        if (s.capturing || !LIVE.includes(s.view.status)) return;
        s.buffer = (s.buffer + chunk).slice(-MAX_BUFFER);
        const parsed = parseSetupTokenOutput(s.buffer);
        if (parsed.token) {
          const token = parsed.token;
          s.buffer = "";
          s.capturing = true;
          void deps.storeToken(s.companyId, token).then(
            () => finish(s, "completed"),
            (err: unknown) => finish(s, "failed", `Could not store the sign-in: ${err instanceof Error ? err.message : "unknown error"}`),
          );
          pty.kill();
          return;
        }
        if (s.view.status === "starting" && parsed.url && parsed.promptSeen) s.view = { ...s.view, status: "waiting_for_code", url: parsed.url };
      });
      pty.on("error", (err: Error) => {
        if (s.capturing || !LIVE.includes(s.view.status)) return;
        finish(s, "failed", `Could not start the Claude Code sign-in: ${err.message}`);
      });
      pty.once("exit", (code: number) => {
        if (s.capturing || !LIVE.includes(s.view.status)) return;
        finish(s, "failed", code === 0 ? "Claude Code ended the sign-in without a token" : `Claude Code exited with code ${code} before the sign-in finished`);
      });
      return s.view;
    },
    get(id: string): ClaudeLoginSession | null {
      return sessions.get(id)?.view ?? null;
    },
    async submitCode(id: string, code: string): Promise<ClaudeLoginSession> {
      const s = sessions.get(id);
      if (!s) throw new NotFoundError("Sign-in session not found", { sessionId: id });
      if (s.view.status !== "waiting_for_code") throw new ConflictError("This sign-in is not waiting for a code", { status: s.view.status });
      s.view = { ...s.view, status: "completing", url: null };
      s.pty?.write(code);
      await new Promise((r) => setTimeout(r, settleMs));
      s.pty?.write("\r");
      return s.view;
    },
    cancel(id: string): ClaudeLoginSession {
      const s = sessions.get(id);
      if (!s) throw new NotFoundError("Sign-in session not found", { sessionId: id });
      if (!LIVE.includes(s.view.status)) return s.view;
      finish(s, "cancelled");
      s.pty?.kill();
      return s.view;
    },
  };
}
export type ClaudeLoginService = ReturnType<typeof createClaudeLoginService>;
