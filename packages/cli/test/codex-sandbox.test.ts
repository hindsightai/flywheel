import assert from "node:assert/strict";
import { test } from "node:test";
import type { Exec } from "../src/exec";
import { ensureCodexSandbox } from "../src/codex-sandbox";

const ok = { code: 0, stdout: "", stderr: "" };
const denied = { code: 1, stdout: "", stderr: "bwrap: setting up uid map: Permission denied" };
const ubuntu = { platform: "linux" as const, ubuntuHost: () => true, root: false, protectedHelper: () => true };

test("Ubuntu repair installs the distro helper, activates its profile, then verifies Codex as the user", async () => {
  const calls: string[][] = [];
  const lines: string[] = [];
  let probed = 0;
  const exec: Exec = async (file, args, opts) => {
    calls.push([file, ...args]);
    if (file === "codex") {
      assert.deepEqual(args, ["sandbox", "-c", 'sandbox_mode="workspace-write"', "-c", "sandbox_workspace_write.network_access=true", "--", "/bin/pwd"]);
      assert.ok(opts?.cwd);
      assert.match(opts.cwd, /flywheel-codex-probe-/);
      return ++probed === 1 ? denied : { ...ok, stdout: opts.cwd };
    }
    return file === "/usr/bin/test" ? { ...ok, code: 1 } : ok;
  };
  await ensureCodexSandbox(exec, (line) => lines.push(line), ubuntu);
  assert.deepEqual(calls.filter(([f]) => f === "/usr/bin/sudo").map((call) => call.slice(3)), [
    ["/usr/bin/apt-get", "install", "-y", "--no-install-recommends", "bubblewrap", "apparmor-profiles"],
    ["/usr/bin/ln", "-sT", "/usr/share/apparmor/extra-profiles/bwrap-userns-restrict", "/etc/apparmor.d/bwrap-userns-restrict"],
    ["/usr/sbin/apparmor_parser", "-r", "/usr/share/apparmor/extra-profiles/bwrap-userns-restrict"],
  ]);
  assert.equal(probed, 2);
  assert.match(lines.at(-1)!, /ran a shell command/);
});

test("a working sandbox, another error, or another host needs no privileged command", async () => {
  for (const [result, isUbuntu] of [[ok, true], [{ ...denied, stderr: "out of space" }, true], [denied, false]] as const) {
    await ensureCodexSandbox(async (file, _args, opts) => {
      assert.equal(file, "codex");
      return { ...result, stdout: opts!.cwd! };
    }, () => {}, { ...ubuntu, ubuntuHost: () => isUbuntu });
  }
});

test("the installer respects disabled and site-edited AppArmor profiles", async () => {
  for (const disabled of [true, false]) {
    const lines: string[] = [];
    await ensureCodexSandbox(async (file, args) => {
      if (file === "codex") return denied;
      if (file === "/usr/bin/test") return { ...ok, code: disabled ? 0 : 1 };
      if (file === "/usr/bin/cmp") return { ...ok, code: 1 };
      assert.equal(disabled, false);
      assert.ok(!args.includes("/usr/sbin/apparmor_parser"));
      return ok;
    }, (line) => lines.push(line), ubuntu);
    assert.match(lines.at(-1)!, /administrator/);
  }
});

test("a writable or substituted system helper never receives a profile", async () => {
  const lines: string[] = [];
  await ensureCodexSandbox(async (file, args) => {
    if (file === "codex") return denied;
    if (file === "/usr/bin/test") return { ...ok, code: 1 };
    assert.ok(args.includes("/usr/bin/apt-get"));
    return ok;
  }, (line) => lines.push(line), { ...ubuntu, protectedHelper: () => false });
  assert.match(lines.at(-1)!, /ownership and permissions/);
});
