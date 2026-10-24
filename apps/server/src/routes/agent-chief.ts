import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { Database } from "@hindsight-os/db";
import { OkrAgreed, OkrTreeDraft, OkrTreeResult, OrgProposalRequest, OrgProposalResult, type Actor, type Agent, type ApprovalSubject, type KeyResult, type OrientationStage } from "@hindsight-os/shared";
import { requireAgentPrincipal, type AgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { lockCompany } from "../repos/companies";
import { listSubtreeGoals } from "../repos/goals";
import type { AgentService } from "../services/agents";
import type { ApprovalService } from "../services/approvals";
import type { GoalService } from "../services/goals";
import type { KeyResultService } from "../services/key-results";
import type { OkrTreeService } from "../services/okr-tree";
import type { OrientationRow, OrientationService } from "../services/orientation";
import type { TrustService } from "../services/trust";
import { errorResponse } from "./responses";

const tags = ["Agent (chief of staff)"];

const treeRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/okr-tree",
  tags,
  summary: "draft_okr_tree: write (or rewrite) the objective tree as draft goals with key results on its leaves; the orientation moves to okr",
  request: { body: { required: true, content: { "application/json": { schema: OkrTreeDraft } } } },
  responses: {
    201: { description: "The objective tree: the root objective and the whole tree under it", content: { "application/json": { schema: OkrTreeResult } } },
    400: errorResponse("A digit in a title, a fourth level, key results on a parent, or a basis that names no row of this company"),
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
  orientation: Pick<OrientationService, "find" | "onAgreed" | "onProposal">;
  goals: Pick<GoalService, "get">;
  keyResults: Pick<KeyResultService, "list">;
  /** P10b: the board is a tree now, and this service is the whole of how one is written (D12). */
  okrTree: Pick<OkrTreeService, "draft">;
  approvals: Pick<ApprovalService, "createWithin" | "cancelWithin" | "list">;
  db: Database;
}

const AGREED: readonly OrientationStage[] = ["team_pending", "team", "running", "complete"];
const DEFAULT_RATIONALE = "The team to deliver the agreed objective";

/**
 * P10a Task 7: the three routes behind the Chief of Staff's desk tools (`draft_okr_tree`, `mark_okr_agreed`, `propose_team`).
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

  /** Every key result on the objective tree rooted at `rootId` — the leaves', since a parent carries none. */
  async function treeKeyResults(companyId: string, rootId: string): Promise<KeyResult[]> {
    const subtree = await listSubtreeGoals(deps.db, companyId, rootId);
    const perGoal = await Promise.all(subtree.map((goal) => deps.keyResults.list(companyId, goal.id)));
    return perGoal.flat();
  }

  app.openapi(treeRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["objectives:write"]);
    const { chief } = await requireChief(p);
    const result = await deps.okrTree.draft(p.companyId, chief.id, c.req.valid("json"));
    return c.json(result, 201);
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
    // P10b: a hire owns a number, and the numbers are on the tree's leaves rather than on the root objective, so the
    // key results of the whole agreed tree are what a proposal may name — not the root's own (it has none).
    const keyResultIds = new Set((await treeKeyResults(p.companyId, orientation.draftGoalId)).map((kr) => kr.id));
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
