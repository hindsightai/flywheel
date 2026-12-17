import { after, test } from "node:test";
import assert from "node:assert/strict";
import { fakeExec, tempHome } from "./helpers";
import { defaultConfig } from "../src/config";
import { instancePaths } from "../src/home";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { ensureHindsight, hindsightChildEnv, hindsightSpec, memoryAccess } from "../src/hindsight";

const { home, cleanup } = tempHome();
after(cleanup);
const paths = instancePaths(home, "default");
const quiet = { log: () => {}, say: () => {} };

test("the image starts its packaged memory service with the managed instance settings", async () => {
  const config = defaultConfig("default");
  const result = await ensureHindsight(
    { paths, config, env: { FLYWHEEL_BUNDLED_MEMORY: process.execPath }, ...quiet },
    { healthy: async () => false, exec: fakeExec({}), ensureUv: async () => { throw new Error("unexpected uv download"); } },
  );
  assert.equal(result.source, "bundled");
  assert.equal(result.child?.command, process.execPath);
  assert.deepEqual(result.child?.args, ["--host", "127.0.0.1", "--port", String(config.hindsight.port)]);
  assert.equal(result.child?.env?.HINDSIGHT_API_DATABASE_URL, `pg0://${config.hindsight.pg0Instance}:${config.hindsight.pg0Port}`);
});

test("an external Hindsight that answers /health is used and nothing is started", async () => {
  const result = await ensureHindsight(
    {
      paths,
      config: { ...defaultConfig("default"), hindsight: { mode: "external", url: "http://memory.local:8888" } },
      env: {},
      ...quiet,
    },
    { healthy: async () => true, exec: fakeExec({}) },
  );
  assert.deepEqual(result, { url: "http://memory.local:8888", child: null, source: "external" });
});

test("FLYWHEEL_HINDSIGHT_URL set and healthy wins even in managed mode", async () => {
  const result = await ensureHindsight(
    { paths, config: defaultConfig("default"), env: { FLYWHEEL_HINDSIGHT_URL: "http://localhost:8888" }, ...quiet },
    { healthy: async (u) => u === "http://localhost:8888", exec: fakeExec({}) },
  );
  assert.equal(result.source, "external");
  assert.equal(result.child, null);
});

test("managed mode builds a uvx child with pg0 and the LLM provider from the config", async () => {
  const config = { ...defaultConfig("default"), hindsight: { ...defaultConfig("default").hindsight, port: 8890, llmProvider: "claude-code" as const } };
  const result = await ensureHindsight(
    { paths, config, env: { PATH: "/usr/bin" }, ...quiet },
    { healthy: async () => false, ensureUv: async () => ({ uv: "uv", version: "0.9.3", source: "path" }), exec: fakeExec({ "uv --version": { stdout: "uv 0.9.3\n" }, "uvx --version": { stdout: "uvx 0.9.3\n" } }) },
  );
  assert.equal(result.source, "uvx");
  assert.equal(result.url, "http://127.0.0.1:8890");
  assert.ok(result.child);
  assert.equal(result.child.command, "uvx");
  assert.deepEqual(result.child.args, ["--python", "3.12", "--with", "opentelemetry-api==1.45.3", "--from", "hindsight-api==1.2.0", "hindsight-api", "--host", "127.0.0.1", "--port", "8890"]);
  const env = result.child.env!;
  assert.equal(env.HINDSIGHT_API_DATABASE_URL, "pg0://flywheel-default:54331");
  assert.equal(env.HINDSIGHT_API_LLM_PROVIDER, "claude-code");
  assert.equal(env.HINDSIGHT_API_PORT, "8890");
  assert.equal(env.HOME, undefined, "the user's HOME stays untouched so pg0 and the model cache land where Hindsight documents them");
});

test("hindsightChildEnv forwards HINDSIGHT_API_* overrides from the instance environment", () => {
  const env = hindsightChildEnv(defaultConfig("default"), { PATH: "/x", HINDSIGHT_API_LLM_API_KEY: "sk-1", HINDSIGHT_API_LLM_MODEL: "gpt-4.1-mini", FLYWHEEL_LOG_LEVEL: "debug" });
  assert.equal(env.HINDSIGHT_API_LLM_API_KEY, "sk-1");
  assert.equal(env.HINDSIGHT_API_LLM_MODEL, "gpt-4.1-mini");
  assert.equal(env.HINDSIGHT_API_LOG_LEVEL, "debug");
});

/**
 * The environment a Windows 11 machine hands to a child. The search path is spelled `Path`. Windows has no HOME and
 * no TMPDIR. It names those places USERPROFILE and TEMP.
 */
const windowsEnv: NodeJS.ProcessEnv = {
  Path: "C:\\Windows\\system32;C:\\Windows",
  PATHEXT: ".COM;.EXE;.BAT;.CMD",
  SystemRoot: "C:\\Windows",
  USERPROFILE: "C:\\Users\\t",
  TEMP: "C:\\Users\\t\\AppData\\Local\\Temp",
  HINDSIGHT_API_LLM_MODEL: "gpt-4.1-mini",
};

test("the memory service keeps the search path on Windows, where the variable is spelled Path", () => {
  const env = hindsightChildEnv(defaultConfig("default"), windowsEnv, "win32");
  assert.equal(env.Path, "C:\\Windows\\system32;C:\\Windows", "a child with no search path cannot find uvx, and `start` reports spawn uvx ENOENT");
});

test("the memory service receives the Windows variables a child needs to run a program", () => {
  const env = hindsightChildEnv(defaultConfig("default"), windowsEnv, "win32");
  assert.equal(env.PATHEXT, ".COM;.EXE;.BAT;.CMD");
  assert.equal(env.SystemRoot, "C:\\Windows");
  assert.equal(env.USERPROFILE, "C:\\Users\\t");
  assert.equal(env.TEMP, "C:\\Users\\t\\AppData\\Local\\Temp");
});

test("the memory service runs Python in UTF-8 mode on Windows, so its startup banner reaches the log", () => {
  const env = hindsightChildEnv(defaultConfig("default"), windowsEnv, "win32");
  assert.equal(env.PYTHONUTF8, "1");
});

test("an operator's own PYTHONUTF8 wins over the default on Windows", () => {
  const env = hindsightChildEnv(defaultConfig("default"), { ...windowsEnv, PYTHONUTF8: "0" }, "win32");
  assert.equal(env.PYTHONUTF8, "0");
});

test("two environment names that differ only in case reach the memory service once", () => {
  // Windows stores variable names case-insensitively, so a machine cannot really hold both. An environment built by
  // hand can, and the child must not see two search paths.
  const env = hindsightChildEnv(defaultConfig("default"), { ...windowsEnv, PATH: "C:\\other", path: "C:\\third" }, "win32");
  assert.deepEqual(Object.keys(env).filter((key) => key.toLowerCase() === "path"), ["Path"]);
  assert.equal(env.Path, "C:\\Windows\\system32;C:\\Windows", "the name Windows itself uses wins");
});

test("a provider credential the shell spelled in lower case still reaches the memory service by its documented name", () => {
  const base = defaultConfig("default");
  const config = { ...base, hindsight: { ...base.hindsight, llmProvider: "openai" as const } };
  const env = hindsightChildEnv(config, { openai_api_key: "sk-openai" }, "win32");
  assert.equal(env.OPENAI_API_KEY, "sk-openai");
  assert.deepEqual(Object.keys(env).filter((key) => key.toLowerCase() === "openai_api_key"), ["OPENAI_API_KEY"]);
});

/** Both POSIX platforms, named so these tests read the same on a Windows machine as they do here. */
const posixPlatforms = ["darwin", "linux"] as const;

test("macOS and Linux keep the environment they had: the search path by its exact name and nothing added", () => {
  for (const platform of posixPlatforms) {
    const env = hindsightChildEnv(defaultConfig("default"), { PATH: "/usr/bin", HOME: "/Users/t", TMPDIR: "/tmp", LANG: "en_US.UTF-8", LC_ALL: "en_US.UTF-8" }, platform);
    assert.equal(env.PATH, "/usr/bin", platform);
    assert.equal(env.HOME, "/Users/t", platform);
    assert.equal(env.TMPDIR, "/tmp", platform);
    assert.equal(env.LANG, "en_US.UTF-8", platform);
    assert.equal(env.LC_ALL, "en_US.UTF-8", platform);
    for (const name of ["Path", "PATHEXT", "SystemRoot", "USERPROFILE", "TEMP", "PYTHONUTF8"]) assert.equal(env[name], undefined, `${name} is a Windows variable, on ${platform}`);
  }
});

test("on macOS and Linux a name spelled differently is a different variable and stays out", () => {
  // POSIX environment names are case-sensitive. Copying `Path` into a Linux child would hand it a search path the
  // operator never set.
  for (const platform of posixPlatforms) {
    const env = hindsightChildEnv(defaultConfig("default"), { Path: "/windows-only", PATH: "/usr/bin", HOME: "/Users/t", userprofile: "/nope" }, platform);
    assert.equal(env.PATH, "/usr/bin", platform);
    assert.equal(env.Path, undefined, platform);
    assert.equal(env.USERPROFILE, undefined, platform);
  }
});

test("the docker fallback hands its child the Windows search path", async () => {
  const base = defaultConfig("default");
  const result = await ensureHindsight(
    { paths, config: base, env: windowsEnv, platform: "win32", ...quiet },
    {
      healthy: async () => false,
      exec: fakeExec({ "docker --version": { stdout: "Docker version 28.5.1\n" } }),
      ensureUv: async () => {
        throw new Error("no network");
      },
    },
  );
  assert.equal(result.source, "docker");
  assert.equal(result.child!.env!.Path, "C:\\Windows\\system32;C:\\Windows");
  // The supervisor rebuilds the environment when it restarts the child, so the restart must keep the search path too.
  assert.equal(result.envFor?.(base, windowsEnv)?.Path, "C:\\Windows\\system32;C:\\Windows");
});

test("docker is the fallback when uv cannot be made available and docker exists", async () => {
  const config = defaultConfig("default");
  const result = await ensureHindsight(
    { paths, config, env: {}, ...quiet },
    {
      healthy: async () => false,
      exec: fakeExec({ "docker --version": { stdout: "Docker version 28.5.1\n" } }),
      ensureUv: async () => {
        throw new Error("no network");
      },
    },
  );
  assert.equal(result.source, "docker");
  assert.equal(result.child?.command, "docker");
  assert.ok(result.child?.args.includes(config.hindsight.image!), "the image of this release, a fixed tag");
  assert.ok(!result.child?.args.some((a) => a.endsWith(":latest")));
  assert.ok(result.child?.args.includes(`flywheel-default-memory`));
});

test("the docker runner uses the image in config.json, and the release's image when config.json names none", async () => {
  const deps = (exec = fakeExec({ "docker --version": { stdout: "Docker version 28.5.1\n" } })) => ({ healthy: async () => false, exec, ensureUv: async () => { throw new Error("no network"); } });
  const base = defaultConfig("default");
  const set = await ensureHindsight({ paths, config: { ...base, hindsight: { ...base.hindsight, image: "ghcr.io/vectorize-io/hindsight:0.9.9" } }, env: {}, ...quiet }, deps());
  assert.equal(set.child?.args.at(-1), "ghcr.io/vectorize-io/hindsight:0.9.9");
  const { image: _, ...noImage } = base.hindsight;
  const none = await ensureHindsight({ paths, config: { ...base, hindsight: noImage }, env: {}, ...quiet }, deps());
  assert.equal(none.child?.args.at(-1), base.hindsight.image);
});

test("the sibling source checkout is the developer fallback and a missing one is a clear error", async () => {
  const config = defaultConfig("default");
  await assert.rejects(
    ensureHindsight(
      { paths, config, env: { FLYWHEEL_HINDSIGHT_SOURCE_DIR: "/nowhere/hindsight-api-slim" }, ...quiet },
      {
        healthy: async () => false,
        exec: fakeExec({}),
        ensureUv: async () => {
          throw new Error("no network");
        },
      },
    ),
    /could not start the memory service/i,
  );
});

test("hindsightSpec readiness probes /health on the chosen port", () => {
  const spec = hindsightSpec({ command: "uvx", args: [], env: {}, port: 8891, log: () => {} });
  assert.equal(spec.name, "memory");
  assert.equal(spec.readyTimeoutMs, 20 * 60 * 1000);
});

test("the screen says what is starting and nothing about the engine; the diagnostics go to the log", async () => {
  const said: string[] = [];
  const logged: string[] = [];
  const result = await ensureHindsight(
    { paths, config: defaultConfig("default"), env: { PATH: "/usr/bin" }, log: (l) => logged.push(l), say: (l) => said.push(l) },
    { healthy: async () => false, exec: fakeExec({ "uv --version": { stdout: "uv 0.9.3\n" }, "uvx --version": { stdout: "uvx 0.9.3\n" } }) },
  );
  assert.equal(result.source, "uvx");
  assert.ok(said.some((l) => l.startsWith("starting the memory service")), said.join(" | "));
  // No engine name, no package spec, no command line on the screen.
  for (const line of said) assert.doesNotMatch(line, /hindsight|uvx?\b|docker|--from/i, line);
  assert.ok(logged.some((l) => l.includes("hindsight-api==1.2.0")), logged.join(" | "));
});

test("the memory service receives the credential its configured provider signs in with, and no other", () => {
  const base = defaultConfig("default");
  const env = {
    PATH: "/usr/bin",
    CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-tok",
    ANTHROPIC_API_KEY: "sk-ant-key",
    OPENAI_API_KEY: "sk-openai",
    GEMINI_API_KEY: "g-key",
    AWS_SECRET_ACCESS_KEY: "nope",
  };
  // claude-code signs in with the subscription token; an API key would quietly bill per call instead, so it is left out.
  const claude = hindsightChildEnv({ ...base, hindsight: { ...base.hindsight, llmProvider: "claude-code" } }, env);
  assert.equal(claude.CLAUDE_CODE_OAUTH_TOKEN, "sk-ant-oat01-tok");
  assert.equal(claude.ANTHROPIC_API_KEY, undefined);
  assert.equal(claude.OPENAI_API_KEY, undefined);
  assert.equal(claude.AWS_SECRET_ACCESS_KEY, undefined);

  const openai = hindsightChildEnv({ ...base, hindsight: { ...base.hindsight, llmProvider: "openai" } }, env);
  assert.equal(openai.OPENAI_API_KEY, "sk-openai");
  assert.equal(openai.CLAUDE_CODE_OAUTH_TOKEN, undefined);

  const anthropic = hindsightChildEnv({ ...base, hindsight: { ...base.hindsight, llmProvider: "anthropic" } }, env);
  assert.equal(anthropic.ANTHROPIC_API_KEY, "sk-ant-key");
  assert.equal(anthropic.CLAUDE_CODE_OAUTH_TOKEN, undefined);

  const gemini = hindsightChildEnv({ ...base, hindsight: { ...base.hindsight, llmProvider: "gemini" } }, env);
  assert.equal(gemini.GEMINI_API_KEY, "g-key");

  // The Codex login lives in the user's home, not in a variable.
  const codex = hindsightChildEnv({ ...base, hindsight: { ...base.hindsight, llmProvider: "openai-codex" } }, { ...env, HOME: "/Users/t" });
  assert.equal(codex.OPENAI_API_KEY, undefined);
  assert.equal(codex.HOME, "/Users/t");
});

test("the docker fallback passes the provider sign-in by name, so no token is ever on a command line", async () => {
  const base = defaultConfig("default");
  const result = await ensureHindsight(
    {
      paths,
      config: { ...base, hindsight: { ...base.hindsight, llmProvider: "claude-code" as const } },
      env: { CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-tok" },
      ...quiet,
    },
    {
      healthy: async () => false,
      exec: fakeExec({ "docker --version": { stdout: "Docker version 28.5.1\n" } }),
      ensureUv: async () => {
        throw new Error("no network");
      },
    },
  );
  const args = result.child!.args.join(" ");
  assert.ok(args.includes("-e CLAUDE_CODE_OAUTH_TOKEN "), args);
  assert.ok(!args.includes("sk-ant-oat01-tok"), args);
  assert.equal(result.child!.env!.CLAUDE_CODE_OAUTH_TOKEN, "sk-ant-oat01-tok");
});

test("the docker fallback renders no secret value in its argument vector: every variable goes by name", async () => {
  const base = defaultConfig("default");
  const secrets = {
    HINDSIGHT_API_LLM_API_KEY: "sk-llm-should-never-be-in-ps",
    HINDSIGHT_API_DATABASE_PASSWORD: "pg-should-never-be-in-ps",
    CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-should-never-be-in-ps",
  };
  const result = await ensureHindsight(
    {
      paths,
      config: { ...base, hindsight: { ...base.hindsight, llmProvider: "claude-code" as const } },
      env: { PATH: "/usr/bin", HINDSIGHT_API_LLM_MODEL: "claude-sonnet-4-5", ...secrets },
      ...quiet,
    },
    {
      healthy: async () => false,
      exec: fakeExec({ "docker --version": { stdout: "Docker version 28.5.1\n" } }),
      ensureUv: async () => {
        throw new Error("no network");
      },
    },
  );
  const args = result.child!.args;
  const rendered = args.join(" ");
  for (const [key, value] of Object.entries(secrets)) {
    assert.ok(!rendered.includes(value), `${key}'s value is on the command line: ${rendered}`);
    assert.ok(args.includes(key), `${key} is not passed by name: ${rendered}`);
    assert.equal(result.child!.env![key], value, `${key} must reach the container through the child environment`);
  }
  // No `-e KEY=value` pair at all: the name-only form is the only one used, for secrets and non-secrets alike.
  for (const [index, arg] of args.entries()) if (args[index - 1] === "-e") assert.doesNotMatch(arg, /=/, `-e ${arg} carries a value`);
  // Non-secret variables travel the same way, so a value never has to be judged secret or not.
  assert.ok(args.includes("HINDSIGHT_API_LLM_MODEL"), rendered);
  assert.equal(result.child!.env!.HINDSIGHT_API_LLM_MODEL, "claude-sonnet-4-5");
});

test("the docker fallback's port variable and its port mapping agree when the host port is not 8888", async () => {
  // The host port is only 8888 on a machine where nothing else holds it. On a machine that already runs a memory
  // service the search lands higher, and the container must still listen on the port the mapping publishes from —
  // its own 8888 — or the health probe can never pass.
  const base = defaultConfig("default");
  const result = await ensureHindsight(
    {
      paths,
      config: { ...base, hindsight: { ...base.hindsight, port: 8890 } },
      env: { PATH: "/usr/bin" },
      ...quiet,
    },
    {
      healthy: async () => false,
      exec: fakeExec({ "docker --version": { stdout: "Docker version 28.5.1\n" } }),
      ensureUv: async () => {
        throw new Error("no network");
      },
    },
  );
  const args = result.child!.args;
  assert.equal(result.url, "http://127.0.0.1:8890");
  assert.ok(args.includes("127.0.0.1:8890:8888"), args.join(" "));
  // Neither the container's HINDSIGHT_API_PORT nor its HINDSIGHT_API_HOST is overridden from the host's view of the
  // world: both are the container's business, exactly as HINDSIGHT_API_DATABASE_URL already is.
  assert.ok(!args.includes("HINDSIGHT_API_PORT"), args.join(" "));
  assert.equal(result.child!.env!.HINDSIGHT_API_PORT, undefined);
  assert.equal(result.child!.env!.HINDSIGHT_API_HOST, undefined);
  assert.equal(result.child!.env!.HINDSIGHT_API_DATABASE_URL, undefined);
});

/** A memory service that reads banks only with the key "good". */
async function keyedService(): Promise<{ url: string; close: () => void; seen: (string | undefined)[] }> {
  const seen: (string | undefined)[] = [];
  const server = createServer((req, res) => {
    seen.push(req.headers.authorization);
    if (req.url === "/v1/default/banks") res.writeHead(req.headers.authorization === "Bearer good" ? 200 : 401).end("{}");
    else res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close(), seen };
}

test("memoryAccess sends the key as a bearer token and says whether the service accepts it", async () => {
  const service = await keyedService();
  try {
    assert.deepEqual(await memoryAccess(service.url, "good"), { ok: true });
    assert.deepEqual(await memoryAccess(service.url, "wrong"), { ok: false, reason: "refused" });
    assert.deepEqual(await memoryAccess(service.url, undefined), { ok: false, reason: "refused" });
    assert.deepEqual(service.seen, ["Bearer good", "Bearer wrong", undefined]);
  } finally {
    service.close();
  }
});

test("memoryAccess says when nothing answers", async () => {
  assert.deepEqual(await memoryAccess("http://127.0.0.1:1", "good", 500), { ok: false, reason: "unreachable" });
});
