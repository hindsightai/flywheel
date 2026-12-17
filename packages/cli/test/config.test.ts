import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempHome } from "./helpers";
import { childEnv, defaultConfig, normalizePublicUrl, readConfig, shownUrl, webUrl, writeConfig } from "../src/config";
import { instancePaths } from "../src/home";
import { VERSION } from "../src/version";

const { home, cleanup } = tempHome();
after(cleanup);
const paths = instancePaths(home, "default");

test("defaultConfig is embedded Postgres, managed Hindsight, loopback ports", () => {
  const c = defaultConfig("default");
  assert.equal(c.version, 1);
  assert.deepEqual(c.server, { port: 4800 });
  assert.deepEqual(c.web, { port: 3200 });
  assert.deepEqual(c.database, { mode: "embedded", port: 54330, engine: "pg0" });
  assert.deepEqual(c.hindsight, { mode: "managed", port: 8888, package: "hindsight-api==1.2.0", image: "ghcr.io/vectorize-io/hindsight:1.2.0", llmProvider: "openai", pg0Instance: "flywheel-default", pg0Port: 54331 });
});

test("defaultConfig takes the memory service's package and image from flywheel in package.json", () => {
  const pkg = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")) as { flywheel: { memoryPackage: string; memoryImage: string } };
  const c = defaultConfig("default");
  assert.equal(c.hindsight.package, pkg.flywheel.memoryPackage);
  assert.equal(c.hindsight.image, pkg.flywheel.memoryImage);
  assert.doesNotMatch(pkg.flywheel.memoryImage, /:latest$/, "the image is a fixed tag");
});

test("writeConfig creates the instance directory and readConfig validates what it reads back", () => {
  writeConfig(paths, defaultConfig("default"));
  assert.ok(existsSync(paths.config));
  const raw = JSON.parse(readFileSync(paths.config, "utf8"));
  assert.equal(typeof raw.updatedAt, "string");
  assert.equal(readConfig(paths)?.database.mode, "embedded");
  assert.equal(readConfig(instancePaths(home, "other")), null);
  writeFileSync(paths.config, "{ \"version\": 1 }");
  assert.throws(() => readConfig(paths), /config\.json/);
});

test("an external config.json from an older release loads with only its address, and writeConfig writes only that", () => {
  const old = {
    version: 1,
    instanceId: "default",
    server: { port: 4800 },
    web: { port: 3200 },
    database: { mode: "embedded", port: 54330 },
    hindsight: {
      mode: "external",
      url: "https://api.hindsight.vectorize.io",
      port: 8888,
      package: "hindsight-api==1.0.0",
      image: "ghcr.io/vectorize-io/hindsight:1.0.0",
      keptFromRelease: { package: "hindsight-api==1.0.0" },
      llmProvider: "claude-code",
      pg0Instance: "flywheel-default",
      pg0Port: 54331,
      runner: "docker",
    },
  };
  writeFileSync(paths.config, JSON.stringify(old));
  const config = readConfig(paths);
  assert.deepEqual(config?.database, old.database, "an existing cluster keeps its original engine");
  assert.deepEqual(config?.hindsight, { mode: "external", url: "https://api.hindsight.vectorize.io" });
  writeConfig(paths, config!);
  assert.deepEqual(JSON.parse(readFileSync(paths.config, "utf8")).hindsight, { mode: "external", url: "https://api.hindsight.vectorize.io" });
});

test("a fake config.json from an older release loads with only its mode", () => {
  writeFileSync(paths.config, JSON.stringify({ ...defaultConfig("default"), hindsight: { ...defaultConfig("default").hindsight, mode: "fake" } }));
  assert.deepEqual(readConfig(paths)?.hindsight, { mode: "fake" });
});

test("an external config.json with no address does not load", () => {
  writeFileSync(paths.config, JSON.stringify({ ...defaultConfig("default"), hindsight: { mode: "external" } }));
  assert.throws(() => readConfig(paths), /hindsight\.url/);
});

test("childEnv maps the config to FLYWHEEL_* variables and lets .env and the process environment override it", () => {
  const config = { ...defaultConfig("default"), hindsight: { ...defaultConfig("default").hindsight, port: 8890 } };
  writeFileSync(paths.envFile, "FLYWHEEL_LOG_LEVEL=debug\nHINDSIGHT_API_LLM_API_KEY=sk-test\n");
  const env = childEnv(paths, config, { PATH: "/usr/bin", FLYWHEEL_LOG_LEVEL: "warn" });
  assert.equal(env.FLYWHEEL_SERVER_PORT, "4800");
  assert.equal(env.FLYWHEEL_WEB_PORT, "3200");
  assert.equal(env.FLYWHEEL_WEB_URL, "http://localhost:3200", "the server sends a browser back to the web app here");
  assert.equal(env.PORT, undefined, "PORT and HOSTNAME are the web server's own; `start` pins them on that child");
  assert.equal(env.HOSTNAME, undefined);
  assert.equal(env.FLYWHEEL_API_URL, "http://127.0.0.1:4800");
  assert.equal(env.FLYWHEEL_DATABASE_URL, "postgresql://flywheel:flywheel@127.0.0.1:54330/flywheel");
  assert.equal(env.FLYWHEEL_HINDSIGHT_URL, "http://127.0.0.1:8890");
  assert.equal(env.FLYWHEEL_HINDSIGHT_MODE, "real");
  assert.equal(env.FLYWHEEL_SECRETS_KEY_FILE, paths.secretsKey);
  assert.equal(env.FLYWHEEL_INSTANCE_DIR, paths.root);
  assert.equal(env.FLYWHEEL_MIGRATIONS_DIR, undefined);
  assert.equal(env.FLYWHEEL_LOG_LEVEL, "warn", "the process environment wins over .env");
  assert.equal(env.HINDSIGHT_API_LLM_API_KEY, "sk-test");
  assert.equal(env.PATH, join(home, "bin") + ":/usr/bin");
});

test("childEnv puts bin first on the Windows search path, which Windows spells Path, and separates entries with ;", () => {
  const env = childEnv(paths, defaultConfig("default"), { Path: "C:\\Windows;C:\\Users\\me\\.local\\bin" }, { platform: "win32" });
  assert.equal(env.Path, `${join(home, "bin")};C:\\Windows;C:\\Users\\me\\.local\\bin`);
  assert.deepEqual(Object.keys(env).filter((key) => key.toUpperCase() === "PATH"), ["Path"], "the child gets one search path variable");
});

test("childEnv tells the server the version it runs, and neither .env nor the process environment can change it", () => {
  const paths = instancePaths(home, "versioned");
  mkdirSync(paths.root, { recursive: true });
  writeFileSync(paths.envFile, "FLYWHEEL_VERSION=9.9.9\n");
  const env = childEnv(paths, defaultConfig("versioned"), { FLYWHEEL_VERSION: "8.8.8" });
  assert.equal(env.FLYWHEEL_VERSION, VERSION);
});

test("childEnv sets no FLYWHEEL_VERSION when the children run from the workspace, so the server reports development", () => {
  const paths = instancePaths(home, "versioned");
  const env = childEnv(paths, defaultConfig("versioned"), { FLYWHEEL_VERSION: "8.8.8" }, { workspace: true });
  assert.equal(env.FLYWHEEL_VERSION, undefined);
});

test("childEnv honours an external database and an external Hindsight", () => {
  const config = {
    ...defaultConfig("default"),
    database: { mode: "external" as const, url: "postgresql://u:p@db.local:5432/flywheel" },
    hindsight: { mode: "external" as const, url: "http://memory.local:8888" },
  };
  const env = childEnv(paths, config, {});
  assert.equal(env.FLYWHEEL_DATABASE_URL, "postgresql://u:p@db.local:5432/flywheel");
  assert.equal(env.FLYWHEEL_HINDSIGHT_URL, "http://memory.local:8888");
});

test("a public address reaches the server and the web app, and agents stay on loopback", () => {
  const paths = instancePaths(home, "public");
  const config = { ...defaultConfig("public"), publicUrl: "https://flywheel.example" };
  const env = childEnv(paths, config, {});
  assert.equal(env.FLYWHEEL_PUBLIC_URL, "https://flywheel.example");
  assert.equal(env.FLYWHEEL_WEB_URL, "https://flywheel.example");
  assert.equal(env.FLYWHEEL_AGENT_API_URL, `http://127.0.0.1:${config.server.port}`);
  assert.equal(env.FLYWHEEL_API_URL, `http://127.0.0.1:${config.server.port}`);
  assert.equal(shownUrl(config), "https://flywheel.example");
});

test("with no public address, nothing changes", () => {
  const config = defaultConfig("plain");
  const env = childEnv(instancePaths(home, "plain"), config, {});
  assert.equal(env.FLYWHEEL_WEB_URL, webUrl(config.web.port));
  assert.equal(env.FLYWHEEL_PUBLIC_URL, undefined);
  assert.equal(shownUrl(config), webUrl(config.web.port));
});

test("a public address needs TLS unless it is this machine, and loses any path", () => {
  assert.equal(normalizePublicUrl("https://flywheel.example/"), "https://flywheel.example");
  assert.equal(normalizePublicUrl("http://localhost:3200"), "http://localhost:3200");
  assert.throws(() => normalizePublicUrl("http://flywheel.example"), /https/);
  assert.throws(() => normalizePublicUrl("not a url"));
});
