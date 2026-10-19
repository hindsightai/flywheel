import { OpenAPIHono } from "@hono/zod-openapi";
import { randomUUID } from "node:crypto";
import type { Database } from "@hindsight-os/db";
import type { HindsightBanks } from "@hindsight-os/hindsight-client";
import type { CurrentUserResolver } from "./auth/current-user";
import type { Config } from "./config";
import type { AppEnv } from "./env";
import { errorBody, toErrorResponse } from "./errors";
import type { Logger } from "./log";
import { agentRoutes } from "./routes/agents";
import { companyRoutes } from "./routes/companies";
import { documentRoutes } from "./routes/documents";
import { goalRoutes } from "./routes/goals";
import { healthRoutes, type HealthDeps } from "./routes/health";
import { inboxRoutes } from "./routes/inbox";
import { meRoutes } from "./routes/me";
import { overviewRoutes } from "./routes/overview";
import { projectRoutes } from "./routes/projects";
import { taskRoutes } from "./routes/tasks";
import { createAgentService } from "./services/agents";
import { createBlockerService } from "./services/blockers";
import { createCompanyService } from "./services/companies";
import { createDocumentService } from "./services/documents";
import { createGoalService } from "./services/goals";
import { createInboxService } from "./services/inbox";
import { createOverviewService } from "./services/overview";
import { createProjectService } from "./services/projects";
import { createTaskService } from "./services/tasks";

export type AppDeps = HealthDeps & {
  log: Logger;
  db: Database;
  hindsight: HindsightBanks;
  currentUser: CurrentUserResolver;
};

export function createApp({ config, deps }: { config: Config; deps: AppDeps }) {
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

  app.route("/", healthRoutes(config, deps));
  app.route("/", meRoutes(deps));
  const companies = createCompanyService({ db: deps.db, hindsight: deps.hindsight, log: deps.log, hindsightUiUrl: config.hindsightUiUrl });
  app.route("/", companyRoutes({ companies, currentUser: deps.currentUser }));
  const agents = createAgentService({ db: deps.db, hindsight: deps.hindsight, log: deps.log, hindsightUiUrl: config.hindsightUiUrl });
  app.route("/", agentRoutes({ agents }));
  const goals = createGoalService({ db: deps.db, log: deps.log });
  app.route("/", goalRoutes({ goals }));
  const projects = createProjectService({ db: deps.db, log: deps.log });
  app.route("/", projectRoutes({ projects }));
  const blockers = createBlockerService({ db: deps.db });
  const tasks = createTaskService({ db: deps.db, log: deps.log, blockers });
  app.route("/", taskRoutes({ tasks, currentUser: deps.currentUser }));
  const documents = createDocumentService({ db: deps.db, log: deps.log });
  app.route("/", documentRoutes({ documents, currentUser: deps.currentUser }));
  const inbox = createInboxService({ db: deps.db });
  app.route("/", inboxRoutes({ inbox, currentUser: deps.currentUser }));
  const overview = createOverviewService({ db: deps.db, inbox });
  app.route("/", overviewRoutes({ overview, currentUser: deps.currentUser }));

  app.doc("/openapi.json", {
    openapi: "3.1.0",
    info: { title: "Hindsight-OS API", version: "0.0.0" },
  });

  app.notFound((c) => c.json(errorBody("not_found", `No route for ${c.req.method} ${c.req.path}`, c.get("requestId")), 404));
  app.onError((err, c) => toErrorResponse(err, c));

  return app;
}

export type App = ReturnType<typeof createApp>;
