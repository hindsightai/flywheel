import type { Database, Executor } from "@hindsight-os/db";
import { AgentHarnessPatch, composeHireCharter, templateRole, type Actor, type Approval, type ApprovalSubject } from "@hindsight-os/shared";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import type { AgentService } from "./agents";
import type { KeyResultService } from "./key-results";
import type { OrientationService } from "./orientation";
import type { TaskService } from "./tasks";

export interface OrgProposalServiceDeps {
  db: Database;
  log: Logger;
  agents: Pick<AgentService, "hireWithin">;
  keyResults: Pick<KeyResultService, "setOwnerWithin">;
  orientation: Pick<OrientationService, "onTeamApproved">;
  tasks: Pick<TaskService, "addCommentInTx">;
}

type OrgProposalSubject = Extract<ApprovalSubject, { kind: "org_proposal" }>;

/** What a declined (or sent-back) proposal says on the Chief's conversation, so she reads the reason where she talks to the Boss. */
export function declineComment(decisionNote: string, next: "rejected" | "revision_requested" = "rejected"): string {
  const note = decisionNote.trim();
  const verb = next === "revision_requested" ? "Sent the team proposal back" : "Declined the team proposal";
  return note ? `${verb}: ${note}` : `${verb}.`;
}

/**
 * P10a Task 10: what the Boss's decision on an `org_proposal` approval does, inside the decision's own transaction.
 *
 * D3: the agents are created on approval, never before — a decline leaves nothing behind. Each hire is `active` the
 * moment it exists (the operator is the actor, so `hireWithin` does not park it in `pending_approval`), reports to the
 * Chief, runs on her harness, and starts with a charter composed from its template role, the objective, and the mission
 * the Boss read on the proposal. D10: the key result a hire was proposed to own is handed to it here. Nobody but the
 * Chief is woken: `hireWithin` creates no task, and approval alone must not start four runs.
 *
 * A decline (or a request for revision) is written to the conversation task as the Boss's comment, which is what wakes
 * the Chief with the reason; the approval row itself stays as `decide()` left it.
 */
export function createOrgProposalService(deps: OrgProposalServiceDeps) {
  const { log } = deps;

  function conversationTaskId(approval: Approval): string | null {
    const id = approval.payload.conversationTaskId;
    return typeof id === "string" && id.length > 0 ? id : null;
  }

  async function hireTeam(tx: Executor, approval: Approval, subject: OrgProposalSubject, by: Actor): Promise<string[]> {
    const companyId = approval.companyId;
    if (approval.requestedBy?.kind !== "agent") throw new ConflictError("An org proposal is raised by the Chief of Staff; this one has no agent requester", { approvalId: approval.id });
    const chief = await findAgent(tx, companyId, approval.requestedBy.id);
    if (!chief) throw new NotFoundError("Agent not found", { companyId, agentId: approval.requestedBy.id });
    const harness = AgentHarnessPatch.safeParse(chief.harness);
    const hired: string[] = [];
    for (const hire of subject.hires) {
      const role = templateRole(hire.templateKey ?? subject.templateKey, hire.roleKey);
      const charter = composeHireCharter({
        roleTitle: hire.title,
        roleCharter: role?.charter ?? `You are the ${hire.title}. ${hire.mission}`,
        objective: subject.objective,
        mission: hire.mission,
      });
      const agent = await deps.agents.hireWithin(
        tx,
        companyId,
        { role: "general", name: hire.name, title: hire.title, charter, status: "active", reportsToAgentId: chief.id, ...(harness.success ? { harness: harness.data } : {}) },
        by,
      );
      hired.push(agent.id);
      if (hire.ownsKeyResultId) await deps.keyResults.setOwnerWithin(tx, companyId, hire.ownsKeyResultId, { kind: "agent", id: agent.id });
    }
    try {
      await deps.orientation.onTeamApproved(companyId, tx);
    } catch (err) {
      // A proposal approved when the orientation is not at `team` (re-approved, or raised by an older flow): the team
      // is still hired; the stage is somebody else's to move.
      if (!(err instanceof ConflictError)) throw err;
      log.warn("org proposal approved outside the team stage; the orientation was left where it was", { companyId, approvalId: approval.id, message: err.message });
    }
    return hired;
  }

  return {
    /**
     * Inside `decide()`'s transaction, after the row is settled and before the requester is woken. `approved` hires the
     * team; `rejected` and `revision_requested` post the reason on the conversation. Returns the hired agent ids.
     */
    async onDecided(tx: Executor, approval: Approval, next: "approved" | "rejected" | "revision_requested", by: Actor, decisionNote: string): Promise<string[]> {
      if (approval.subject.kind !== "org_proposal") throw new ConflictError("Not an org proposal: its subject is not renderable as a team", { approvalId: approval.id, subject: approval.subject.kind });
      if (next === "approved") return hireTeam(tx, approval, approval.subject, by);
      const taskId = conversationTaskId(approval);
      if (!taskId) {
        log.warn("org proposal declined with no conversation task to tell the Chief on", { companyId: approval.companyId, approvalId: approval.id });
        return [];
      }
      await deps.tasks.addCommentInTx(tx, approval.companyId, taskId, { body: declineComment(decisionNote, next === "revision_requested" ? "revision_requested" : "rejected") }, by);
      return [];
    },

    /** The task the Chief is woken on when the proposal is approved: the approval links no task, so the wake rides her conversation. */
    wakeTaskId: conversationTaskId,
  };
}

export type OrgProposalService = ReturnType<typeof createOrgProposalService>;
