import { randomBytes } from "node:crypto";

/**
 * The one line of shell every remote backend shares. `ssh.ts` and both sandbox providers build their command
 * here so that quoting is decided once: a prompt is arbitrary operator and model text, and a single `'` in it
 * must not become a second command.
 *
 * **No profile is sourced, ever.** `SANDBOX-REQUIREMENTS.md`'s firm rule is that the owner of the place supplies
 * a ready PATH; a runtime that sources `/etc/profile` or `~/.bashrc` is repairing someone else's environment and
 * hiding the fact that it was wrong.
 */

/** POSIX single-quoting: everything is literal inside `'…'`, and a `'` is closed, escaped and reopened. */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

export interface RemoteScript {
  command: string;
  args: string[];
  cwd?: string | undefined;
  env?: Record<string, string> | undefined;
  /** Carried in the script as a quoted here-document. There is no staging path anywhere in P4a. */
  stdin?: string | undefined;
  /** `mkdir -p` the cwd first. Kubernetes passes true (a fresh container per command); ssh and modal do not. */
  ensureCwd?: boolean | undefined;
}

/** A shell would read anything else as something other than an assignment, so we refuse rather than emit it. */
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * A delimiter the payload does not contain, so a prompt that is itself about here-documents still runs. The
 * delimiter is **quoted** in the script (`<<'FLYWHEEL_STDIN_…'`), which turns off every expansion inside the body:
 * a `$PATH`, a backtick or a `$(…)` in an agent's prompt is text and not a subshell.
 */
function heredocDelimiter(payload: string): string {
  for (;;) {
    const candidate = `FLYWHEEL_STDIN_${randomBytes(6).toString("hex").toUpperCase()}`;
    if (!payload.includes(candidate)) return candidate;
  }
}

/**
 * `[mkdir -p CWD && ] [cd CWD && ] exec [env K=V …] COMMAND ARGS… [<<'DELIM' … DELIM]`.
 *
 * `exec` replaces the shell, so the process the backend is watching is the command itself and a signal reaches
 * it rather than a wrapper. Every path, value and argument is quoted; an environment variable *name* cannot be
 * quoted and is therefore validated instead.
 */
export function buildRemoteScript(script: RemoteScript): string {
  const parts: string[] = [];
  if (script.cwd) {
    if (script.ensureCwd) parts.push(`mkdir -p ${shellQuote(script.cwd)}`);
    parts.push(`cd ${shellQuote(script.cwd)}`);
  }
  const words = ["exec"];
  const env = Object.entries(script.env ?? {});
  if (env.length > 0) {
    words.push("env");
    for (const [key, value] of env) {
      if (!ENV_NAME.test(key)) throw new Error(`Invalid environment variable name: ${key}`);
      words.push(`${key}=${shellQuote(value)}`);
    }
  }
  words.push(shellQuote(script.command), ...script.args.map(shellQuote));
  parts.push(words.join(" "));
  const line = parts.join(" && ");
  if (script.stdin === undefined) return line;
  const delimiter = heredocDelimiter(script.stdin);
  const body = script.stdin.endsWith("\n") || script.stdin === "" ? script.stdin : `${script.stdin}\n`;
  return `${line} <<${shellQuote(delimiter)}\n${body}${delimiter}\n`;
}
