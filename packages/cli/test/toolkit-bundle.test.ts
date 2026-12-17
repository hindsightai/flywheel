import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempHome } from "./helpers";
import { copyToolkit } from "../src/media-install";
import { bundleToolkit } from "../src/toolkit-bundle.mjs";

const { home, cleanup } = tempHome();
after(cleanup);

const touch = (path: string, body = "x") => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, { mode: 0o644 });
};

test("the bundle lists the toolkit's links instead of holding them, and the install makes them again", () => {
  const source = join(home, "src");
  touch(join(source, "qc", "qc.py"));
  touch(join(source, "video-engine", "build.sh"), "#!/bin/bash\n");
  touch(join(source, "video-engine", "examples", "kit-tour", "scenes", "04-gear.js"));
  touch(join(source, "video-engine", "examples", "hello", "out", "hello.mp4"));
  touch(join(source, "qc", "__pycache__", "qc.pyc"));
  mkdirSync(join(source, "bin"));
  symlinkSync("../qc/qc.py", join(source, "bin", "qc"));
  symlinkSync("04-gear.js", join(source, "video-engine", "examples", "kit-tour", "scenes", "05-rivet.js"));

  const dist = join(home, "dist", "media-toolkit");
  assert.equal(bundleToolkit(source, dist, "279a2f08"), 2);
  assert.ok(!existsSync(join(dist, "bin", "qc")), "npm drops links, so the bundle holds none");
  assert.ok(!existsSync(join(dist, "video-engine", "examples", "hello", "out")));
  assert.ok(!existsSync(join(dist, "qc", "__pycache__")));
  assert.deepEqual(JSON.parse(readFileSync(join(dist, "SYMLINKS.json"), "utf8")), [
    { path: "bin/qc", target: "../qc/qc.py" },
    { path: "video-engine/examples/kit-tour/scenes/05-rivet.js", target: "04-gear.js" },
  ]);
  assert.equal(readFileSync(join(dist, "COMMIT"), "utf8"), "279a2f08\n");

  const tools = join(home, "instance", "media", "tools");
  copyToolkit(dist, "279a2f08", tools);
  assert.ok(lstatSync(join(tools, "bin", "qc")).isSymbolicLink());
  assert.equal(readlinkSync(join(tools, "video-engine", "examples", "kit-tour", "scenes", "05-rivet.js")), "04-gear.js");
  assert.equal(readFileSync(join(tools, "COMMIT"), "utf8"), "279a2f08\n");
  // A script that lost its mode bits in the package runs again.
  assert.equal(statSync(join(tools, "video-engine", "build.sh")).mode & 0o111, 0o111);
});
