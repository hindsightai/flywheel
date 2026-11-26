import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fakeExec, tempHome } from "./helpers";
import { instancePaths } from "../src/home";
import { ensureUv, uvAssetName } from "../src/uv";

const { home, cleanup } = tempHome();
after(cleanup);

test("uvAssetName maps platform and arch to the release asset", () => {
  assert.equal(uvAssetName("darwin", "arm64"), "uv-aarch64-apple-darwin.tar.gz");
  assert.equal(uvAssetName("darwin", "x64"), "uv-x86_64-apple-darwin.tar.gz");
  assert.equal(uvAssetName("linux", "x64"), "uv-x86_64-unknown-linux-gnu.tar.gz");
  assert.equal(uvAssetName("linux", "arm64"), "uv-aarch64-unknown-linux-gnu.tar.gz");
  assert.throws(() => uvAssetName("win32", "x64"), /not supported/);
});

test("a uv on PATH that is new enough is used as is", async () => {
  const exec = fakeExec({ "uv --version": { stdout: "uv 0.9.3 (Homebrew 2025-10-15)\n" } });
  const result = await ensureUv(instancePaths(home, "a"), {
    exec,
    download: async () => {
      throw new Error("must not download");
    },
  });
  assert.deepEqual(result, { uv: "uv", source: "path", version: "0.9.3" });
});

test("a missing or old uv is downloaded into <home>/bin", async () => {
  const paths = instancePaths(home, "b");
  const exec = fakeExec({ "uv --version": { stdout: "uv 0.4.0\n" }, [`${paths.uv} --version`]: { stdout: "uv 0.9.3\n" } });
  let downloaded = "";
  const result = await ensureUv(paths, {
    exec,
    download: async (url, into) => {
      downloaded = url;
      mkdirSync(into, { recursive: true });
      writeFileSync(paths.uv, "#!/bin/sh\n");
      chmodSync(paths.uv, 0o755);
    },
  });
  assert.match(downloaded, /releases\/download\/0\.9\.3\/uv-/);
  assert.ok(existsSync(paths.uv));
  assert.deepEqual(result, { uv: paths.uv, source: "downloaded", version: "0.9.3" });
});
