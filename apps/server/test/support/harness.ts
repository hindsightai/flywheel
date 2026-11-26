import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CatalogSkill } from "@hindsight-os/skills-catalog";
import { createSkillGit, type SkillGit } from "../../src/services/skill-git";
import { serve } from "@hono/node-server";
import { EventEmitter } from "node:events";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { eq } from "drizzle-orm";
import { runs } from "@hindsight-os/db";
import { createTestDatabase, type TestDatabase } from "@hindsight-os/db/testing";
import { createFakeHindsight, type FakeHindsight, type HindsightBanks } from "@hindsight-os/hindsight-client";
import type { User } from "@hindsight-os/shared";
import { createFakeAdapter } from "../../src/adapters/fake";
import { createAdapterRegistry } from "../../src/adapters/registry";
import { createProviderRegistry } from "../../src/environments/registry";
import { createApp, createServices, type AppDeps, type App, type Services } from "../../src/app";
import { identityResolver } from "../../src/auth/current-user";
import { defaultSlots } from "../../src/slots/defaults";
import { loadSlots } from "../../src/slots/loader";
import type { Slots } from "@hindsight-os/shared";
import type { Config } from "../../src/config";
import type { Logger } from "../../src/log";
import { findOperator } from "../../src/repos/users";
import type { Runtime } from "../../src/runtime";
import type { PtyChild } from "../../src/services/claude-login";
import type { ExecResult, HarnessProbeDeps } from "../../src/services/harnesses";
import { createFakeMcp } from "./fake-mcp";
import { createFakeSlack } from "./fake-slack";
import { createFakeAgentMail } from "./fake-agentmail";
import { createFakeDiscord } from "./fake-discord";
import { createFakeTelegram } from "./fake-telegram";
import { createFakeTeams } from "./fake-teams";
import { createFakeGithub } from "./fake-github";
import { createFakeProvider } from "./fake-provider";

export const silentLog: Logger = { debug() {}, info() {}, warn() {}, error() {} };

/** The pseudo-terminal `claude setup-token` would get: tests emit its lines and read back what was typed. */
export class FakePty extends EventEmitter implements PtyChild {
  written: string[] = [];
  killed = false;
  write(input: string) {
    this.written.push(input);
  }
  kill() {
    this.killed = true;
    this.emit("exit", 0);
  }
}

/** What a harness probe sees on a machine with nothing installed; `ctx.harnessesWith` replaces parts of it. */
const emptyMachine = (): HarnessProbeDeps => ({
  home: "/home/hos-test",
  which: async () => null,
  exec: async () => ({ code: 127, stdout: "", stderr: "" }),
  exists: () => false,
  readJson: () => null,
});

/** One CLI the probes should find, with the version it reports and whether its login check passes. */
export interface ScriptedBinary {
  binary: string;
  path?: string;
  version?: string;
  loggedIn?: boolean;
}

export interface TestContext {
  app: App;
  db: TestDatabase["db"];
  /** The raw postgres.js handle, for a test that needs its own connection (a held row lock, say). */
  sql: TestDatabase["sql"];
  hindsight: FakeHindsight;
  /** The seeded operator as the API returns it; refreshed by reset(). */
  operator: User;
  /** The runtime handle: `tick()`, `drain()`, the run service, the bus, and the services a request cannot reach. */
  runtime: Runtime;
  /**
   * Every service, as `createServices` built it: the handful a test must drive directly (the vault's `rotate`, a
   * policy counter, the expiry sweeps) are not on `ctx.runtime`, which is the scheduler handle and exposes only
   * what the run loop needs. P5a's `secrets`, `secretProposals`, `toolPolicies`, `toolRuntime` and
   * `toolActionRequests` are all reached through here.
   */
  services: Services;
  /** The steerable fake harness every hire lands on: `behave()` before a tick, `releaseAll()` to let sleeping runs finish, `calls` to inspect what agents saw. */
  fakeAdapter: ReturnType<typeof createFakeAdapter>;
  /**
   * The connector every tool connection is opened through: `serve()` what a connection advertises, `answer()` or
   * `fail()` a call, `failConnect()` a whole session, and read `calls` and `opened` back. No child is spawned and
   * no socket opened; reset() clears it.
   */
  fakeMcp: ReturnType<typeof createFakeMcp>;
  /** The slots the app runs on. A test can stub a method, such as the role the TENANCY slot gives a person. */
  slots: Slots;
  /**
   * The sandbox provider every `sandbox` environment is opened through: steer it with `probeOk`,
   * `validateErrors`, `failAcquire` or `capabilities`, and read `acquired` / `released` / `destroyed` /
   * `destroyedWith` / `execs` back. Nothing is created anywhere and no call leaves the process; reset() clears it.
   */
  fakeProvider: ReturnType<typeof createFakeProvider>;
  /**
   * The Slack workspace every channel talks to: `whoIs()` a speaker, `installWith()` a workspace, `failPosts()` a
   * refused token, and read `posted` back to see what the agent actually said. Nothing leaves the process.
   */
  fakeSlack: ReturnType<typeof createFakeSlack>;
  /**
   * The mail provider every email channel talks to: `failReplies()` a refused key, `failInstall()` a connect that
   * does not finish, and read `replies` back to see what the agent actually sent and which address it came from.
   * Nothing leaves the process and no mail is ever sent.
   */
  fakeAgentMail: ReturnType<typeof createFakeAgentMail>;
  /**
   * The Discord server every channel talks to. Owns a real Ed25519 keypair: `signRequest()` signs a body the way
   * Discord does and `publicKeyHex` is what an install hands over, so the signature the door checks is a real one.
   */
  fakeDiscord: ReturnType<typeof createFakeDiscord>;
  /**
   * Telegram. `webhooks` is what `setWebhook` was given — the URL and the secret — and `webhookSecret` is the
   * header value an inbound update has to carry back.
   */
  fakeTelegram: ReturnType<typeof createFakeTelegram>;
  /**
   * Microsoft. Owns a real RSA keypair: `signToken()` mints a bearer token the way Microsoft does and `keys` is
   * served to the door as Microsoft's published key set, so the door's JWT check is the production one.
   */
  fakeTeams: ReturnType<typeof createFakeTeams>;
  /**
   * The GitHub account every channel talks to: `registerAs()` an App, `installedOn()` an account, `failReplies()`
   * a rejected key, and read `replies` back to see what the agent actually wrote on a pull request.
   */
  fakeGithub: ReturnType<typeof createFakeGithub>;
  /** The remote of each repository a test made, by `owner/name`. A test names a local path, so no call leaves the machine. */
  repositoryRemotes: Map<string, string>;
  /** The terminal the Claude sign-in would run on; replaced by reset(). */
  claudePty: FakePty;
  /** Put a CLI on the machine the harness probes see (nothing else is found); reset() clears it. */
  harnessesWith(...binaries: ScriptedBinary[]): void;
  /** Empty every table, re-seed the operator, and clear the fake Hindsight. Call in beforeEach. */
  reset(): Promise<void>;
  close(): Promise<void>;
  /** JSON request against the in-process app; `headers` carries an agent key (`authorization`) or a run binding (`x-hos-run-id`). */
  request(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Response>;
  /**
   * Serve the app on a loopback port for a child process (the stdio MCP server) that must reach it over HTTP.
   * The port is ephemeral unless one is given; the live adapter test picks one first, because `config.publicUrl`
   * (what agents are told to call back on) is fixed when the context is built.
   */
  listen(port?: number): Promise<{ url: string; close(): Promise<void> }>;
}

export interface TestContextOptions {
  /** Replaces the fake for the app under test (the gated live test passes the real client). `ctx.hindsight` stays the unused fake. */
  hindsight?: HindsightBanks;
  /**
   * `manual` (the default): an enqueued wake stays pending until the suite calls `ctx.runtime.tick()`, so no run ever starts on
   * its own. `auto` is the product behaviour: an enqueue and a finished run kick the scheduler.
   */
  runtime?: "manual" | "auto";
  /** The scheduler's claim lock_timeout; the admission_lock test passes 200 so three refusals take well under a second. */
  claimLockTimeoutMs?: number;
  /** P5b close: the SDK's `auth()` for direct OAuth sign-ins; a suite hands in one that never dials out. */
  oauthAuth?: AppDeps["oauthAuth"];
  /** P5b close: where subscription deliveries go; a suite is the other end. */
  publicMcpFetch?: AppDeps["publicMcpFetch"];
  /** Browsers: the suite is Browser Use Cloud. */
  browserRequest?: AppDeps["browserRequest"];
  browserCdp?: AppDeps["browserCdp"];
  /** Browsers part 2: a host over a fake launcher, or null for "no Chromium here". Defaults to null: a suite never starts a real browser by accident. */
  browserLocal?: AppDeps["browserLocal"];
  /** P4b D4: the relay a replica reaches a browser it did not start through; a suite records the calls. */
  browserRelayFetch?: AppDeps["browserRelayFetch"];
  /**
   * A database of this suite's own (`<base>_test_<suffix>`) instead of the worker's. Each Vitest worker has its
   * own database, `<base>_test_<worker id>`, copied from a template the global setup migrates, and the files of
   * one worker run one after another. So a lock held in one file no longer stalls a reset in another. A suffix
   * is still needed for a database a suite drops (`freshDatabase`), and for a second context inside one file,
   * because creating a context resets its database. Lowercase letters, digits and underscores; it starts with a
   * letter, so it never names a worker's database.
   */
  databaseSuffix?: string;
  /**
   * Drop and recreate that database before migrating.
   *
   * For a suite that owns its database: without it the database is created once and reused across commits,
   * and a half-applied migration history left by an aborted run is inherited forever. That is what happened
   * to the governance-race suite — its database carried a watermark from an older schema, so a later run
   * re-applied a migration whose table already existed and failed in `beforeAll` with "relation already
   * exists", which reads like a flaky race and is not one.
   */
  freshDatabase?: boolean;
  /**
   * P6b W12: a fake git for skill sources, so no clone ever leaves the process; and a catalog a test can
   * ship, so an update can be proved visible. Absent, the service gets no git at all and uses the shipped
   * catalog — a source refresh then fails with a sentence, which is also a test.
   */
  skillGit?: SkillGit;
  skillCatalog?: () => CatalogSkill[];
  skillSolutionCatalog?: () => CatalogSkill[];
  /**
   * Task 7.1: the `HOS_<SLOT>_*` variables the slots load from, as `process.env` gives them to the server. Never
   * read from `process.env` here, so that one suite's slot cannot reach another suite.
   */
  slotEnv?: Record<string, string>;
}

export async function createTestContext(configOverrides: Partial<Config> = {}, options: TestContextOptions = {}): Promise<TestContext> {
  const t = await createTestDatabase(
    options.databaseSuffix === undefined ? {} : { suffix: options.databaseSuffix, ...(options.freshDatabase ? { fresh: true } : {}) },
  );
  const config: Config = {
    serverPort: 0,
    serverHost: "127.0.0.1",
    databaseUrl: "postgresql://unused",
    hindsightUrl: "http://hs.test",
    hindsightApiKey: undefined,
    accessToken: undefined,
    hindsightUiUrl: undefined,
    hindsightMode: "fake",
    // A key is configured, so secret writes work; it is this suite's own, never an instance's.
    secretsKey: "b".repeat(64),
    logLevel: "error",
    runLogMaxBytes: 8_388_608,
    runtime: "off",
    runtimeTickMs: 30_000,
    fakeAdapter: true,
    // The in-process stub connector belongs to the Playwright flow; a server test hands in its own `deps.mcp`.
    stubMcp: false,
    chromiumNoSandbox: false,
    publicUrl: "http://hos.test",
    webUrl: "http://web.hos.test",
    agentMcpBin: undefined,
    instanceDir: undefined,
    secretsKeyFile: undefined,
    browserRelayUrl: undefined,
    browserRelayToken: undefined,
    version: "development",
    releaseFile: undefined,
    releaseNotesFile: undefined,
    // The decision model answers from the fake's map. A suite sets the answers it needs.
    decideUrl: "http://decide.test",
    decideApiKey: undefined,
    decideMode: "fake",
    decideThresholdsFile: undefined,
    ...configOverrides,
    agentApiUrl: configOverrides?.agentApiUrl ?? configOverrides?.publicUrl ?? "http://hos.test",
  };
  const hindsight = createFakeHindsight();
  // No PATH probe and no CLI ever spawned: detection answers from what a test scripted, nothing from the machine.
  let probes = emptyMachine();
  const probeDeps: HarnessProbeDeps = {
    get home() {
      return probes.home;
    },
    which: (binary) => probes.which(binary),
    exec: (file, args) => probes.exec(file, args),
    exists: (path) => probes.exists(path),
    readJson: (path) => probes.readJson(path),
  };
  let claudePty = new FakePty();
  // Outside a request there is no Hono context, so the harness reads the seeded operator directly.
  const operator = async (): Promise<User> => {
    const user = await findOperator(t.db);
    if (!user) throw new Error("test database has no seeded operator");
    return user;
  };
  // The fake adapter calls the agent API the way a real harness does, through HTTP against this very app (no port needed).
  const repositoryRemotes = new Map<string, string>();
  const appRef: { app: App | null } = { app: null };
  const fakeAdapter = createFakeAdapter(
    async (input, init) => {
      if (!appRef.app) throw new Error("the app is not built yet");
      return appRef.app.request(input, init);
    },
    async () => (await t.db.select({ id: runs.id }).from(runs).where(eq(runs.status, "running"))).map((r) => r.id),
  );
  // No PATH probe, no CLI ever spawned: the CLIs report `missing`, nothing is recommended, and the fake is steerable.
  const registry = createAdapterRegistry({ includeFake: true, fake: fakeAdapter, detect: false });
  // The suite's own provider instance, injected the same way the fake harness is: without it `ctx.fakeProvider`
  // would be a handle on an object the server never sees.
  const fakeProvider = createFakeProvider();
  const providers = createProviderRegistry({ includeFake: true, fake: fakeProvider.module });
  // Every MCP session the app opens goes through this, exactly as `createFakeAdapter` stands in for a harness.
  const fakeMcp = createFakeMcp();
  // The workspace on the other side of every channel, injected for the same reason the fake connector is.
  const fakeSlack = createFakeSlack();
  // And the mailbox on the other side of every email channel, for the same reason.
  const fakeAgentMail = createFakeAgentMail();
  const fakeDiscord = createFakeDiscord();
  const fakeTelegram = createFakeTelegram();
  const fakeTeams = createFakeTeams();
  const fakeGithub = createFakeGithub();
  // The slots load as they do at boot. With no IDENTITY slot named, every request runs as the seeded Boss.
  const { slots, provides } = await loadSlots({
    env: options.slotEnv ?? {},
    context: { db: t.db, log: silentLog },
    defaults: defaultSlots({ hindsightUrl: config.hindsightUrl, hindsightApiKey: config.hindsightApiKey, operator }),
  });
  const deps = {
    log: silentLog,
    db: t.db,
    sql: t.sql,
    hindsight: options.hindsight ?? hindsight,
    // The resolver production uses: the IDENTITY slot, which is the default unless the suite names one.
    currentUser: identityResolver(slots.IDENTITY),
    slots,
    provides,
    registry,
    providers,
    harnessProbes: probeDeps,
    spawnPty: () => claudePty,
    mcp: fakeMcp.connector,
    slack: fakeSlack.client,
    agentmail: fakeAgentMail.client,
    discord: fakeDiscord.client,
    telegram: fakeTelegram.client,
    teams: fakeTeams.client,
    teamsKeys: fakeTeams.keys,
    github: fakeGithub.client,
    repositoryUrl: (repository: { owner: string; name: string }) => repositoryRemotes.get(`${repository.owner}/${repository.name}`) ?? `/nonexistent/${repository.owner}/${repository.name}.git`,
    pingPostgres: async () => ({ ok: true as const, latencyMs: 1 }),
    pingHindsight: async () => ({ ok: true as const, latencyMs: 1 }),
    skillGit: options.skillGit ?? createSkillGit({ git: { run: async () => { throw new Error("no git in tests"); } }, rootDir: join(tmpdir(), `hos-skills-${randomUUID()}`) }),
    skillCatalog: options.skillCatalog,
    skillSolutionCatalog: options.skillSolutionCatalog,
    oauthAuth: options.oauthAuth,
    publicMcpFetch: options.publicMcpFetch,
    browserRequest: options.browserRequest,
    browserCdp: options.browserCdp,
    browserLocal: options.browserLocal === undefined ? null : options.browserLocal,
    browserRelayFetch: options.browserRelayFetch,
    // A start at the browser limit does not wait in a test. A suite that needs the wait builds its own service.
    browserLimitWaitMs: 0,
    runtime: {
      // Manual: nothing ticks unless the suite calls ctx.runtime.tick(). Auto: the product behaviour.
      autoKick: options.runtime === "auto",
      // With the fake adapter on (the default), hires land on it, so a suite that drives the runtime never spawns a real CLI;
      // `fakeAdapter: false` leaves the hire default to the registry (`process` here, since nothing is detected).
      defaultHarness: config.fakeAdapter ? () => ({ kind: "fake", config: {} }) : undefined,
      claimLockTimeoutMs: options.claimLockTimeoutMs,
    },
  };
  const services = createServices({ config, deps });
  const app = createApp({ config, deps, services });
  appRef.app = app;

  /**
   * Let every sleeping fake run finish and every launch settle, so no run outlives the test that started it. A run launched a
   * moment ago may not have reached its sleep yet (it logs and marks its start first), so release again until nothing is in flight.
   */
  const settle = async () => {
    for (;;) {
      await fakeAdapter.releaseAll();
      const drained = await Promise.race([services.runtime.drain().then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 25))]);
      if (drained) return;
    }
  };

  const ctx: TestContext = {
    app,
    db: t.db,
    sql: t.sql,
    hindsight,
    operator: await operator(),
    runtime: services.runtime,
    services,
    fakeAdapter,
    repositoryRemotes,
    fakeMcp,
    slots,
    fakeProvider,
    fakeSlack,
    fakeAgentMail,
    fakeDiscord,
    fakeTelegram,
    fakeTeams,
    fakeGithub,
    claudePty,
    harnessesWith(...binaries) {
      const found = new Map(binaries.map((b) => [b.binary, b]));
      probes = {
        ...emptyMachine(),
        which: async (binary) => found.get(binary)?.path ?? (found.has(binary) ? `/bin/${binary}` : null),
        exec: async (file, args): Promise<ExecResult> => {
          const scripted = found.get(file);
          if (!scripted) return { code: 127, stdout: "", stderr: "" };
          if (args[0] === "--version") return { code: 0, stdout: `${file} ${scripted.version ?? "1.0.0"}\n`, stderr: "" };
          return scripted.loggedIn ? { code: 0, stdout: "Logged in as scripted@example.com\n", stderr: "" } : { code: 1, stdout: "", stderr: "" };
        },
      };
    },
    async reset() {
      await settle();
      // A sweep after a rule edit runs in the background. It must end before the tables go.
      await services.personRules.idle();
      // A note routes after the response of its trigger, such as a person's answer. It must end before the tables go.
      await services.feedbackRouter.idle();
      fakeAdapter.behave({});
      repositoryRemotes.clear();
      // The record of what agents saw belongs to the test that drove them. It accumulated across a whole file
      // before P4a, which made `calls[0]` the first run of the *suite* and `toHaveLength(0)` unwritable — a test
      // asserting that no adapter was reached would read the previous test's runs and fail for the wrong reason.
      fakeAdapter.calls.length = 0;
      // Before the tables go: a slot the last test started is a live child in the service's map, and the row it
      // points at is about to be deleted. Nothing this suite starts is allowed to outlive the test that did.
      await services.toolRuntime.stopAll();
      // Same for plugin workers: a child the last test installed must not outlive it, and its schema goes with its row.
      await services.plugins.stopAll();
      fakeMcp.reset();
      fakeProvider.reset();
      fakeSlack.reset();
      fakeAgentMail.reset();
      fakeDiscord.reset();
      fakeTelegram.reset();
      fakeTeams.reset();
      fakeGithub.reset();
      probes = emptyMachine();
      claudePty = new FakePty();
      ctx.claudePty = claudePty;
      await t.reset();
      for (const { nspname } of await t.sql<{ nspname: string }[]>`select nspname from pg_namespace where nspname like 'plugin_%'`) await t.sql.unsafe(`drop schema if exists "${nspname}" cascade`);
      hindsight.reset();
      ctx.operator = await operator();
    },
    async close() {
      services.runtime.stop();
      await services.toolRuntime.stopAll();
      await services.plugins.stopAll();
      await settle();
      await services.organizationEvents.stop();
      await t.close();
    },
    async request(method, path, body, headers) {
      const init: RequestInit = { method };
      const merged: Record<string, string> = { ...(headers ?? {}) };
      if (body !== undefined) {
        merged["content-type"] = "application/json";
        init.body = JSON.stringify(body);
      }
      if (Object.keys(merged).length > 0) init.headers = merged;
      return app.request(path, init);
    },
    async listen(requestedPort = 0) {
      const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
        const s = serve({ fetch: app.fetch, port: requestedPort, hostname: "127.0.0.1" }, () => resolve(s));
      });
      // The live browser socket is attached to the server, not mounted in the app, exactly as `index.ts` does it.
      // An upgraded socket leaves the server's own connection list, so closing it is this helper's to do: a
      // `server.close()` with one still open never calls back, and the test hangs rather than fails.
      const upgraded = new Set<Duplex>();
      server.on("upgrade", (request, socket, head) => {
        upgraded.add(socket);
        socket.on("close", () => upgraded.delete(socket));
        if (app.live.upgrade(request, socket, head)) return;
        socket.destroy();
      });
      const { port } = server.address() as AddressInfo;
      return {
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise<void>((resolve, reject) => {
            for (const socket of upgraded) socket.destroy();
            upgraded.clear();
            if ("closeAllConnections" in server) server.closeAllConnections();
            server.close((err) => (err ? reject(err) : resolve()));
          }),
      };
    },
  };
  return ctx;
}
