import { buildRemoteScript, shellQuote } from "../../src/environments/shell";

describe("shellQuote", () => {
  it("survives a single quote, a space, a newline and a dollar", () => {
    expect(shellQuote("it's a $PATH\nwith spaces")).toBe(`'it'"'"'s a $PATH\nwith spaces'`);
  });
});

describe("buildRemoteScript", () => {
  it("cds, sets env, and execs the command with its arguments quoted", () => {
    expect(buildRemoteScript({ command: "node", args: ["-e", "console.log(1)"], cwd: "/w", env: { A: "b c" } })).toBe(
      `cd '/w' && exec env A='b c' 'node' '-e' 'console.log(1)'`,
    );
  });

  it("carries stdin in the script as a quoted here-document, because no backend has a path to stage into", () => {
    // Task 8's modal test and Task 7's kubernetes one both assert the prompt is in the argv. There is no staging
    // step anywhere in P4a: a provider gets one call with one script, and `ProviderExecRequest` has no file API.
    const script = buildRemoteScript({ command: "cat", args: [], stdin: "the prompt" });
    expect(script).toContain("the prompt");
    // Quoted delimiter: the shell must not expand $PATH or a backtick inside an agent's prompt.
    expect(script).toMatch(/<< *'FLYWHEEL_STDIN_[A-Z0-9]+'/);
    expect(script).toMatch(/\nFLYWHEEL_STDIN_[A-Z0-9]+\n?$/);
  });

  it("picks a delimiter the payload does not contain, so a prompt about here-documents still runs", () => {
    const script = buildRemoteScript({ command: "cat", args: [], stdin: "FLYWHEEL_STDIN_A\nFLYWHEEL_STDIN_AB\n" });
    const delimiter = /<< *'(FLYWHEEL_STDIN_[A-Z0-9]+)'/.exec(script)![1]!;
    expect(script.split(`\n${delimiter}\n`)).toHaveLength(2); // the terminator appears exactly once
  });

  it("creates the working directory when the caller owns it, and does not when the caller does not", () => {
    // Kubernetes starts a fresh container per command and `/workspace` is not in `node:24`; ssh and modal run
    // somewhere the operator or the SDK already arranged, and `mkdir -p` there would be us making a decision.
    expect(buildRemoteScript({ command: "x", args: [], cwd: "/workspace", ensureCwd: true })).toBe(`mkdir -p '/workspace' && cd '/workspace' && exec 'x'`);
    expect(buildRemoteScript({ command: "x", args: [], cwd: "/workspace" })).toBe(`cd '/workspace' && exec 'x'`);
  });

  it("refuses an environment variable name a shell would not accept, rather than emitting it", () => {
    expect(() => buildRemoteScript({ command: "x", args: [], env: { "A-B": "1" } })).toThrow(/A-B/);
  });

  it("sources no profile, because the sandbox contract says the owner supplies a ready PATH", () => {
    expect(buildRemoteScript({ command: "x", args: [] })).not.toMatch(/profile|bashrc|nvm/);
  });
});
