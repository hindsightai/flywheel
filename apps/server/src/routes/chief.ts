import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { Database } from "@hindsight-os/db";
import { ChiefMessageCreate, ChiefState, OkrAgreed, TaskComment, type OrientationStage } from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver, type RequestActor } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { ConflictError, NotFoundError } from "../errors";
import type { OrientationRow, OrientationService } from "../services/orientation";
import type { TaskService } from "../services/tasks";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Chief of Staff"];

/** The Boss's agreement, in the words the thread carries so the Chief reads it like anything else the Boss said. */
export const AGREEMENT_SENTENCE = "That's right, Chief. The objective and key results are agreed. What team do we need to deliver them?";

const AGREED: readonly OrientationStage[] = ["team_pending", "team", "running", "complete"];

const stateRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/chief",
  tags,
  summary: "The home page's one read: the Chief, the orientation stage, both boards, and the run whose words are streaming",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Where the orientation stands", content: { "application/json": { schema: ChiefState } } },
    404: errorResponse("The company has no Chief of Staff orientation"),
  },
});

const messageRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/chief/messages",
  tags,
  summary: "Say something to the Chief: a comment by the operator on her conversation task, which wakes her",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ChiefMessageCreate } } } },
  responses: {
    201: { description: "The comment as the thread shows it", content: { "application/json": { schema: TaskComment } } },
    400: errorResponse("Validation failed"),
    401: errorResponse("This route is for the operator"),
    404: errorResponse("The company has no Chief of Staff orientation"),
  },
});

const agreeRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/chief/agree",
  tags,
  summary: "Agree the OKR board: the goal becomes active, the orientation moves to team_pending, and the agreement is said on the thread; idempotent once agreed",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "The stage the orientation is at", content: { "application/json": { schema: OkrAgreed } } },
    401: errorResponse("This route is for the operator"),
    404: errorResponse("The company has no Chief of Staff orientation"),
    409: errorResponse("Nothing is on the desk to agree yet"),
  },
});

export interface ChiefRouteDeps {
  principal: PrincipalResolver;
  orientation: Pick<OrientationService, "find" | "state" | "onAgreed">;
  tasks: Pick<TaskService, "addComment" | "addCommentInTx">;
  db: Database;
}

/**
 * P10a Task 9: the home's three routes. D1: what the Boss types is a comment on the conversation task, so the Chief is
 * woken `commented` like any assignee and the thread is the whole record. D4: the board's buttons send what the Boss
 * could have typed; only Agree acts directly, and even it says its sentence on the thread so the Chief reads the
 * agreement as the Boss's words rather than as a stage number that changed under her.
 */
export function chiefRoutes(deps: ChiefRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();

  async function requireOrientation(companyId: string): Promise<OrientationRow> {
    const row = await deps.orientation.find(companyId);
    if (!row) throw new NotFoundError("This company has no Chief of Staff orientation", { companyId });
    return row;
  }

  app.openapi(stateRoute, async (c) => c.json(await deps.orientation.state(c.req.valid("param").companyId), 200));

  app.openapi(messageRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    const user = await requireUser(deps.principal, c);
    const row = await requireOrientation(companyId);
    const actor: RequestActor = { kind: "user", id: user.id };
    return c.json(await deps.tasks.addComment(companyId, row.conversationTaskId, c.req.valid("json"), actor), 201);
  });

  app.openapi(agreeRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    const user = await requireUser(deps.principal, c);
    const row = await requireOrientation(companyId);
    // Idempotent: the Chief may have agreed through her tool in the run the Boss's words triggered. Nothing is said twice.
    if (AGREED.includes(row.stage)) return c.json({ stage: row.stage }, 200);
    if (row.stage !== "okr") throw new ConflictError("Nothing is on the desk to agree yet", { stage: row.stage });
    const actor: RequestActor = { kind: "user", id: user.id };
    try {
      const stage = await deps.db.transaction(async (tx) => {
        // The stage and the sentence land together: a transition without its words, or words without the transition, is
        // a thread the Chief cannot read straight. The in-transaction path skips two post-commit effects on purpose:
        // the fixed sentence is not operator feedback worth retaining, and the conversation is never channel-bound.
        const agreed = await deps.orientation.onAgreed(companyId, tx);
        await deps.tasks.addCommentInTx(tx, companyId, agreed.conversationTaskId, { body: AGREEMENT_SENTENCE }, actor);
        return agreed.stage;
      });
      return c.json({ stage }, 200);
    } catch (err) {
      // Two agreements at once (the Boss's click and the Chief's tool): the loser reads what the winner left and answers it.
      if (!(err instanceof ConflictError)) throw err;
      const current = await requireOrientation(companyId);
      if (AGREED.includes(current.stage)) return c.json({ stage: current.stage }, 200);
      throw err;
    }
  });

  return app;
}
