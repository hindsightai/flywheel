import { OpenAPIHono } from "@hono/zod-openapi";
import { randomUUID } from "node:crypto";
import type { Database } from "@hindsight-os/db";
import type { HindsightBanks } from "@hindsight-os/hindsight-client";
import type { AgentHarness } from "@hindsight-os/shared";
import { companyGuard, createActorResolver, createPrincipalResolver } from "./auth/current-actor";
import type { CurrentUserResolver } from "./auth/current-user";
import type { Config } from "./config";
import type { AppEnv } from "./env";
import { errorBody, toErrorResponse } from "./errors";
import type { Logger } from "./log";
import { agentMeRoutes } from "./routes/agent-me";
import { agentRoutes } from "./routes/agents";
import { companyRoutes } from "./routes/companies";
import { documentRoutes } from "./routes/documents";
import { goalRoutes } from "./routes/goals";
import { healthRoutes, type HealthDeps } from "./routes/health";
import { inboxRoutes } from "./routes/inbox";
import { meRoutes } from "./routes/me";
import { overviewRoutes } from "./routes/overview";
import { projectRoutes } from "./routes/projects";
import { runRoutes } from "./routes/runs";
import { taskRoutes } from "./routes/tasks";
import { RunEventBus } from "./runtime/event-bus";
import { createRunService } from "./runtime/runs";
import { createAgentApiService } from "./services/agent-api";
import { createAgentKeyService } from "./services/agent-keys";
import { createAgentService } from "./services/agents";
import { createBlockerService } from "./services/blockers";
import { createCompanyService } from "./services/companies";
import { createDocumentService } from "./services/documents";
import { createGoalService } from "./services/goals";
import { createInboxService } from "./services/inbox";
import { createOverviewService } from "./services/overview";
import { createProjectService } from "./services/projects";
import { createTaskService } from "./services/tasks";
import { createWakeService } from "./services/wakes";

export interface RuntimeOptions {
  /** Called after a wake becomes pending: the scheduler's kick from Task 6 on. Defaults to a no-op; the test harness keeps it so. */
  onWakeEnqueued?: (() => void) | undefined;
  /** The harness a hire gets when the request names none: the registry's recommendation from Task 8 on. Defaults to `process`. */
  defaultHarness?: (() => AgentHarness) | undefined;
}

export type AppDeps = HealthDeps & {
  log: Logger;
  db: Database;
  hindsight: HindsightBanks;
  currentUser: CurrentUserResolver;
  runtime?: RuntimeOptions | undefined;
};

/** Every service and resolver the routes are built over, so the test harness can drive them without a request. */
export function createServices({ config, deps }: { config: Config; deps: AppDeps }) {
  // One resolver for the operator and for agents: a bearer key makes the caller an agent, bound to a run when the header names one.
  const principal = createPrincipalResolver(deps.db, deps.currentUser);
  const currentActor = createActorResolver(principal);
  const companies = createCompanyService({ db: deps.db, hindsight: deps.hindsight, log: deps.log, hindsightUiUrl: config.hindsightUiUrl });
  const keys = createAgentKeyService({ db: deps.db });
  const blockers = createBlockerService({ db: deps.db });
  // Run rows, events, and logs; the bus fans every event out to SSE subscribers in this process.
  const bus = new RunEventBus();
  const runs = createRunService({ db: deps.db, log: deps.log, bus, logMaxBytes: config.runLogMaxBytes });
  const wakes = createWakeService({
    db: deps.db,
    log: deps.log,
    blockers,
    onEnqueued: deps.runtime?.onWakeEnqueued ?? (() => {}),
    // Task 8 asks the registry; until then any stored harness counts as configured.
    harnessConfigured: (harness) => harness !== null,
  });
  const agents = createAgentService({
    db: deps.db,
    hindsight: deps.hindsight,
    log: deps.log,
    hindsightUiUrl: config.hindsightUiUrl,
    keys,
    blockers,
    wakes,
    runs,
    defaultHarness: deps.runtime?.defaultHarness ?? (() => ({ kind: "process", config: {} })),
  });
  const agentApi = createAgentApiService({ db: deps.db });
  const goals = createGoalService({ db: deps.db, log: deps.log });
  const projects = createProjectService({ db: deps.db, log: deps.log });
  const tasks = createTaskService({ db: deps.db, log: deps.log, blockers, wakes });
  const documents = createDocumentService({ db: deps.db, log: deps.log });
  const inbox = createInboxService({ db: deps.db });
  const overview = createOverviewService({ db: deps.db, inbox });
  return { principal, currentActor, companies, keys, blockers, bus, runs, wakes, agents, agentApi, goals, projects, tasks, documents, inbox, overview };
}
export type Services = ReturnType<typeof createServices>;

export function createApp({ config, deps, services = createServices({ config, deps }) }: { config: Config; deps: AppDeps; services?: Services }) {
  const { principal, currentActor, companies, keys, bus, runs, agents, agentApi, goals, projects, tasks, documents, inbox, overview } = services;
  const app = new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const fields = result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
        return c.json(errorBody("validation_failed", "Request validation failed", c.get("requestId"), { fields }), 400);
      }
      return undefined;
    },
  });

  // Register before any route: every error body and response header carries the request id,
  // and handlers reach the logger through `c.get("log")`.
  app.use("*", async (c, next) => {
    c.set("requestId", c.req.header("x-request-id") ?? randomUUID());
    c.set("log", deps.log);
    await next();
    c.header("x-request-id", c.get("requestId"));
  });

  app.use("/api/v1/companies/:companyId/*", companyGuard(principal));

  app.route("/", healthRoutes(config, deps));
  app.route("/", meRoutes(deps));
  app.route("/", companyRoutes({ companies, currentUser: deps.currentUser }));
  app.route("/", agentRoutes({ agents, keys, currentActor }));
  app.route("/", agentMeRoutes({ principal, agentApi }));
  app.route("/", goalRoutes({ goals }));
  app.route("/", projectRoutes({ projects }));
  app.route("/", taskRoutes({ tasks, currentActor, runs, bus }));
  app.route("/", runRoutes({ runs, bus }));
  app.route("/", documentRoutes({ documents, currentActor }));
  app.route("/", inboxRoutes({ inbox, principal }));
  app.route("/", overviewRoutes({ overview, principal }));

  app.doc("/openapi.json", {
    openapi: "3.1.0",
    info: { title: "Hindsight-OS API", version: "0.0.0" },
  });

  app.notFound((c) => c.json(errorBody("not_found", `No route for ${c.req.method} ${c.req.path}`, c.get("requestId")), 404));
  app.onError((err, c) => toErrorResponse(err, c));

  // The runtime handle the harness drives without a request (the Task 6 scheduler joins it).
  return Object.assign(app, { runtime: { bus, runs } });
}

export type App = ReturnType<typeof createApp>;
