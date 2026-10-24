import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { Database, Executor } from "@hindsight-os/db";
import { GoalCreate, OkrAgreed, OkrDraft, OkrDraftResult, OrgProposalRequest, OrgProposalResult, slugify, type Actor, type Agent, type ApprovalSubject, type GoalDetail, type OrientationStage } from "@hindsight-os/shared";
import { requireAgentPrincipal, type AgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { lockCompany } from "../repos/companies";
import { findGoal, findGoalBySlug } from "../repos/goals";
import type { AgentService } from "../services/agents";
import type { ApprovalService } from "../services/approvals";
import type { GoalService } from "../services/goals";
import type { KeyResultService } from "../services/key-results";
import type { OrientationRow, OrientationService } from "../services/orientation";
import type { TrustService } from "../services/trust";
import { errorResponse } from "./responses";

const tags = ["Agent (chief of staff)"];

const draftRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/okr-drafts",
  tags,
  summary: "draft_okr: write (or rewrite) the OKR board as a draft goal with two or three key results; the orientation moves to okr",
  request: { body: { required: true, content: { "application/json": { schema: OkrDraft } } } },
  responses: {
    201: { description: "The draft goal with its key results", content: { "application/json": { schema: OkrDraftResult } } },
    400: errorResponse("An objective with a digit, fewer than two key results, or a key result without a target or a date"),
    401: errorResponse("No or invalid agent key"),
    403: errorResponse("Missing claim, or the caller is not the Chief of Staff"),
    404: errorResponse("The company has no orientation"),
    409: errorResponse("The objective is already agreed; the board is closed to the Chief"),
  },
});

const agreeRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/okr-drafts/agree",
  tags,
  summary: "mark_okr_agreed: the Boss said the draft is right; the goal becomes active and the orientation moves to team_pending",
  responses: {
    200: { description: "Agreed", content: { "application/json": { schema: OkrAgreed } } },
    401: errorResponse("No or invalid agent key"),
    403: errorResponse("Missing claim, or the caller is not the Chief of Staff"),
    404: errorResponse("The company has no orientation"),
    409: errorResponse("There is no draft on the board, or the orientation is not at okr"),
  },
});

const proposeRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/org-proposals",
  tags,
  summary: "propose_team: put a team on the Boss's desk as an org_proposal approval; an earlier pending proposal is cancelled first",
  request: { body: { required: true, content: { "application/json": { schema: OrgProposalRequest } } } },
  responses: {
    201: { description: "The proposal, pending the Boss", content: { "application/json": { schema: OrgProposalResult } } },
    400: errorResponse("A hire owns a key result that is not on the draft goal"),
    401: errorResponse("No or invalid agent key"),
    403: errorResponse("Missing claim, or the caller is not the Chief of Staff"),
    404: errorResponse("The company has no orientation"),
    409: errorResponse("The Boss has not agreed the objective yet"),
  },
});

export interface AgentChiefRouteDeps {
  principal: PrincipalResolver;
  trust: TrustService;
  agents: Pick<AgentService, "get">;
  orientation: Pick<OrientationService, "find" | "onDraft" | "onAgreed" | "onProposal">;
  goals: Pick<GoalService, "createWithin" | "patchWithin" | "get">;
  keyResults: Pick<KeyResultService, "replaceWithin" | "list">;
  approvals: Pick<ApprovalService, "createWithin" | "cancelWithin" | "list">;
  db: Database;
}

const AGREED: readonly OrientationStage[] = ["team_pending", "team", "running", "complete"];
const DEFAULT_RATIONALE = "The team to deliver the agreed objective";

/** A slug for the draft goal that no goal of the company has yet: the objective's words, numbered when they are taken. */
async function freeSlug(tx: Executor, companyId: string, title: string): Promise<string> {
  const base = slugify(title) || "objective";
  for (let n = 1; ; n += 1) {
    const candidate = n === 1 ? base : `${base.slice(0, 60)}-${n}`;
    if (!(await findGoalBySlug(tx, companyId, candidate))) return candidate;
  }
}

/**
 * P10a Task 7: the three routes behind the Chief of Staff's desk tools (`draft_okr`, `mark_okr_agreed`, `propose_team`).
 * Each takes the agent door, the tool's claim, and then the one check no claim expresses: the caller is the company's
 * Chief of Staff, the agent the orientation was opened on. The claims are a cap the operator can widen; the desk is hers
 * alone. Every stage change goes through the orientation service (D2), inside the same transaction as the rows it is
 * about, so a refused transition leaves no half-written board.
 */
export function agentChiefRoutes(deps: AgentChiefRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();

  /** The caller as the Chief, with her orientation; 403 for any other agent, 404 for a company with no orientation. */
  async function requireChief(p: AgentPrincipal): Promise<{ chief: Agent; orientation: OrientationRow }> {
    const chief = await deps.agents.get(p.companyId, p.agentId);
    if (chief.role !== "chief_of_staff") throw new ForbiddenError(`${chief.name} is not the Chief of Staff; the desk tools are hers`, { agentId: chief.id });
    const orientation = await deps.orientation.find(p.companyId);
    if (!orientation) throw new NotFoundError("This company has no Chief of Staff orientation", { companyId: p.companyId });
    if (orientation.chiefAgentId !== chief.id) throw new ForbiddenError(`${chief.name} is not the Chief of Staff this orientation was opened on`, { agentId: chief.id });
    return { chief, orientation };
  }

  app.openapi(draftRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["objectives:write"]);
    const { chief, orientation } = await requireChief(p);
    const body = c.req.valid("json");
    const goalId = await deps.db.transaction(async (tx) => {
      if (!(await lockCompany(tx, p.companyId))) throw new NotFoundError("Company not found", { companyId: p.companyId });
      // A redraft rewrites the board the Boss is looking at; a first draft (or one after the earlier goal left `draft`) makes a new one.
      const existing = orientation.draftGoalId ? await findGoal(tx, p.companyId, orientation.draftGoalId) : null;
      let id: string;
      if (existing && existing.status === "draft") {
        id = existing.id;
        if (existing.title !== body.objective) await deps.goals.patchWithin(tx, p.companyId, id, { title: body.objective });
      } else {
        const owner: Actor = { kind: "agent", id: chief.id };
        const slug = await freeSlug(tx, p.companyId, body.objective);
        const created = await deps.goals.createWithin(tx, p.companyId, GoalCreate.parse({ title: body.objective, slug, status: "draft", owner }));
        id = created.id;
      }
      await deps.keyResults.replaceWithin(tx, p.companyId, id, body.keyResults);
      await deps.orientation.onDraft(p.companyId, id, tx);
      return id;
    });
    const goal: GoalDetail = await deps.goals.get(p.companyId, goalId);
    return c.json({ goal }, 201);
  });

  app.openapi(agreeRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["objectives:write"]);
    await requireChief(p);
    const row = await deps.orientation.onAgreed(p.companyId);
    return c.json({ stage: row.stage }, 200);
  });

  app.openapi(proposeRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["org:propose"]);
    const { chief, orientation } = await requireChief(p);
    const body = c.req.valid("json");
    // Checked before anything is written, in the Chief's words; the transition inside the transaction is the race guard.
    if (!AGREED.includes(orientation.stage)) throw new ConflictError("The Boss has not agreed the objective yet", { stage: orientation.stage });
    if (orientation.stage !== "team_pending" && orientation.stage !== "team") throw new ConflictError(`The orientation is at ${orientation.stage}; a proposal is not expected here`, { stage: orientation.stage });
    if (!orientation.draftGoalId) throw new ConflictError("The orientation has no agreed objective to propose a team for", { stage: orientation.stage });
    const goal = await deps.goals.get(p.companyId, orientation.draftGoalId);
    const keyResultIds = new Set(goal.keyResults.map((kr) => kr.id));
    const fields = body.hires.flatMap((hire, index) => (hire.ownsKeyResultId && !keyResultIds.has(hire.ownsKeyResultId) ? [{ path: `hires.${index}.ownsKeyResultId`, message: "Not a key result of the agreed objective" }] : []));
    if (fields.length > 0) throw new ValidationError("Request validation failed", { fields });

    const requestedBy: Actor = { kind: "agent", id: chief.id };
    const subject: ApprovalSubject = { kind: "org_proposal", objective: body.objective ?? goal.title, budgetCents: body.budgetCents, templateKey: body.templateKey, hires: body.hires };
    const approval = await deps.db.transaction(async (tx) => {
      // The lock makes "one proposal on the desk" true under two calls at once: the second waits, then sees the first.
      if (!(await lockCompany(tx, p.companyId))) throw new NotFoundError("Company not found", { companyId: p.companyId });
      // One proposal on the desk at a time: whatever the Chief put there before and the Boss has not decided is withdrawn.
      // A proposal sent back for revision is still decidable, so it is withdrawn too; otherwise an old one could hire a second team.
      const open = (await deps.approvals.list(p.companyId, "all")).items.filter((a) => a.kind === "org_proposal" && (a.status === "pending" || a.status === "revision_requested") && a.requestedBy?.kind === "agent" && a.requestedBy.id === chief.id);
      for (const earlier of open) await deps.approvals.cancelWithin(tx, p.companyId, earlier.id, requestedBy);
      // D10: not linked to the conversation task, so the Boss's thread never shows an "approval pending" sentence on her own conversation.
      const created = await deps.approvals.createWithin(
        tx,
        p.companyId,
        { kind: "org_proposal", title: "Team proposal", rationale: body.rationale ?? DEFAULT_RATIONALE, payload: { goalId: goal.id, conversationTaskId: orientation.conversationTaskId }, subject, taskIds: [] },
        requestedBy,
      );
      await deps.orientation.onProposal(p.companyId, created.id, tx);
      return created;
    });
    return c.json({ approval }, 201);
  });

  return app;
}
