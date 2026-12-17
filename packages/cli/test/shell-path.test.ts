import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempHome } from "./helpers";
import { addLauncherToPath } from "../src/shell-path";

test("a new Bash shell finds the launcher after repeated onboarding", () => {
  const { home, cleanup } = tempHome();
  try {
    const bin = join(home, "Flywheel's files", "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "flywheel"), "#!/bin/sh\necho found\n", { mode: 0o755 });
    const env = { HOME: home, SHELL: "/bin/bash", PATH: "/usr/bin:/bin" };
    writeFileSync(join(home, ".bash_profile"), "export EXISTING_SETTING=kept\n");
    addLauncherToPath(bin, env, () => {});
    const profile = readFileSync(join(home, ".bash_profile"), "utf8");
    addLauncherToPath(bin, env, () => {});
    assert.equal(readFileSync(join(home, ".bash_profile"), "utf8"), profile);
    assert.equal(execFileSync("bash", ["-c", '. "$HOME/.bash_profile"; . "$HOME/.bashrc"; echo "$EXISTING_SETTING"; flywheel; echo "$PATH"'], { env, encoding: "utf8" }), `kept\nfound\n${bin}:${env.PATH}\n`);
  } finally { cleanup(); }
});
