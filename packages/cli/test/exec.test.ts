import { test } from "node:test";
import assert from "node:assert/strict";
import { commandFor } from "../src/exec";

// Windows installs npm as npm.cmd, and Node starts no .cmd file without a shell. `npm` on its own is ENOENT there.
const nodeDir = "C:\\Program Files\\nodejs";
const execPath = `${nodeDir}\\node.exe`;
const npmCli = `${nodeDir}\\node_modules\\npm\\bin\\npm-cli.js`;

test("on Windows, npm runs as npm-cli.js under the running Node", () => {
  const exists = (path: string) => path === npmCli;
  assert.deepEqual(commandFor("npm", ["install", "--omit=dev"], { platform: "win32", execPath, exists }), {
    file: execPath,
    args: [npmCli, "install", "--omit=dev"],
    shell: false,
  });
});

test("on Windows, npm goes through the shell when Node has no npm-cli.js beside it", () => {
  assert.deepEqual(commandFor("npm", ["view", "flywheel@latest", "version"], { platform: "win32", execPath, exists: () => false }), {
    file: "npm",
    args: ["view", "flywheel@latest", "version"],
    shell: true,
  });
});

test("macOS and Linux start npm and every other command as given", () => {
  for (const platform of ["darwin", "linux"] as const) {
    assert.deepEqual(commandFor("npm", ["install"], { platform, execPath: "/usr/bin/node", exists: () => true }), { file: "npm", args: ["install"], shell: false });
  }
  assert.deepEqual(commandFor("uv", ["--version"], { platform: "win32", execPath, exists: () => true }), { file: "uv", args: ["--version"], shell: false });
});
