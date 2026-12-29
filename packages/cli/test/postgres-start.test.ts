import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { defaultConfig, writeConfig } from "../src/config";
import { instancePaths } from "../src/home";
import { pg0Asset, PG0_RELEASE } from "../src/pg0";
import { tempHome } from "./helpers";

for (const engine of ["legacy", "pg0"]) {
  test(`start explains a failed ${engine} launch and points to the instance log`, { skip: engine === "pg0" && process.platform === "win32" }, (t) => {
    const { home, cleanup } = tempHome();
    t.after(cleanup);
    const paths = instancePaths(home, "default");
    const config = defaultConfig("default");
    config.database = { mode: "embedded", port: 54998, ...(engine === "pg0" ? { engine: "pg0" as const } : {}) };
    writeConfig(paths, config);
    if (engine === "pg0") {
      mkdirSync(paths.bin, { recursive: true });
      writeFileSync(join(paths.bin, `${PG0_RELEASE}-${pg0Asset()}`),
        "#!/bin/sh\necho 'Execution of PostgreSQL by a user with administrative permissions is not permitted.' >&2\nexit 1\n", { mode: 0o755 });
    } else {
      // Force the real server to exit before readiness without touching an existing database.
      mkdirSync(paths.postgres, { recursive: true });
      writeFileSync(join(paths.postgres, "PG_VERSION"), "99");
    }
    const result = spawnSync(process.execPath, ["--import", "tsx", "src/index.ts", "start", "--foreground"], {
      env: { ...process.env, FLYWHEEL_HOME: home, FLYWHEEL_INSTANCE: "default" }, encoding: "utf8", timeout: 20000,
    });
    assert.equal(result.status, 1, result.stderr);
    const log = join(paths.logs, "postgres.log");
    assert.ok(result.stderr.includes(log), result.stderr);
    const reason = engine === "pg0" ? /administrative permissions/ : /postgresql.conf|incompatible|configuration file/i;
    assert.match(result.stderr, reason);
    assert.match(readFileSync(log, "utf8"), reason);
    if (engine === "pg0") assert.match(result.stderr, /without administrator rights/i);
  });
}
