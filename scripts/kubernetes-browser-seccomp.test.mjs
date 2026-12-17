import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const generator = fileURLToPath(new URL("./kubernetes-browser-seccomp.mjs", import.meta.url));
for (const arch of ["arm64", "amd64"]) {
  test("the " + arch + " browser policy permits Chromium to build its nested sandbox", () => {
    const policy = JSON.parse(execFileSync(process.execPath, [generator, arch], { encoding: "utf8" }));
    assert.equal(policy.defaultAction, "SCMP_ACT_ERRNO");
    const allowed = new Set(policy.syscalls.filter(rule => rule.action === "SCMP_ACT_ALLOW").flatMap(rule => rule.names));
    for (const name of ["clone", "unshare", "setns", "chroot"]) assert.ok(allowed.has(name), name);
    for (const name of ["bpf", "init_module", "reboot", "open_by_handle_at"]) assert.ok(!allowed.has(name), name);
    assert.ok(policy.syscalls.every(rule => !rule.includes && !rule.excludes));
  });
}
