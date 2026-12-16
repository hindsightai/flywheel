import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { instancePaths, resolveHome, resolveInstanceId } from "../src/home";

test("the home defaults to ~/.flywheel and FLYWHEEL_HOME overrides it", () => {
  assert.equal(resolveHome({ HOME: "/Users/x" }), "/Users/x/.flywheel");
  assert.equal(resolveHome({ HOME: "/Users/x", FLYWHEEL_HOME: "/tmp/h" }), "/tmp/h");
  assert.equal(resolveHome({ HOME: "/Users/x", FLYWHEEL_HOME: "~/elsewhere" }), "/Users/x/elsewhere");
});

test("the instance id defaults to 'default' and must be a slug", () => {
  assert.equal(resolveInstanceId({}), "default");
  assert.equal(resolveInstanceId({ FLYWHEEL_INSTANCE: "work" }), "work");
  assert.equal(resolveInstanceId({}, "lab-2"), "lab-2");
  assert.throws(() => resolveInstanceId({}, "Not Ok"), /instance id/);
});

test("instancePaths lays out one directory per instance plus the shared bin", () => {
  const p = instancePaths("/tmp/h", "default");
  assert.deepEqual(p, {
    home: "/tmp/h",
    bin: join("/tmp/h", "bin"),
    managedCli: join("/tmp/h", "bin", "flywheel"),
    uv: join("/tmp/h", "bin", "uv"),
    instanceId: "default",
    root: join("/tmp/h", "default"),
    config: join("/tmp/h", "default", "config.json"),
    envFile: join("/tmp/h", "default", ".env"),
    secretsKey: join("/tmp/h", "default", "secrets.key"),
    postgres: join("/tmp/h", "default", "postgres"),
    logs: join("/tmp/h", "default", "logs"),
    run: join("/tmp/h", "default", "run"),
    pidFile: join("/tmp/h", "default", "run", "supervisor.pid"),
    stateFile: join("/tmp/h", "default", "run", "state.json"),
    credentialSignal: join("/tmp/h", "default", "run", "credentials.changed"),
  });
});
