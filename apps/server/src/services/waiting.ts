import { and, asc, eq, inArray } from "drizzle-orm";
import { approvals, caseTaskLinks, taskApprovals, type Database } from "@hindsight-os/db";
import type { ApprovalStatus, Case, WaitingApprovalStep, WaitingGroup, WaitingQueue } from "@hindsight-os/shared";
import { toActor } from "../db/actors";
import { NotFoundError } from "../errors";
import { listFunctions } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import type { PipelineService } from "./pipelines";

export interface WaitingServiceDeps {
  db: Database;
  /** The work items themselves. A work item is a case, so the case service answers what is owed. */
  pipelines: Pick<PipelineService, "listCases">;
}

/**
 * Waiting on a person.
 *
 * One read of one question: what does a person owe. A work item owes a person when it carries an ask. So the
 * queue is the open work items whose `asks` is set, grouped by the function that owns them.
 *
 * This does not replace `services/inbox.ts`, which computes a similar list from six sources. P5 looked at the
 * two and kept both. The inbox answers what needs the operator across the whole company, including five
 * sources no stop can answer: a question an agent asked, a spent budget, a comment held under review, a
 * credential, and an account to connect. This answers which work items a person owes, under which function.
 */
export function createWaitingService(deps: WaitingServiceDeps) {
  const { db } = deps;

  /**
   * The approval chain of a set of work items, oldest first.
   *
   * A work item's approvals hang off the tasks doing its work. `case_task_links` names the tasks and
   * `task_approvals` names their approvals. One query covers the whole queue, because a queue of thirteen
   * must not be thirteen round trips.
   *
   * Governance is out of scope for P2, so a chain holds what the work has actually been sent for. A function
   * with no approval rule yet has an empty chain. The screen says so rather than inventing a step.
   */
  async function chains(companyId: string, caseIds: string[]): Promise<Map<string, WaitingApprovalStep[]>> {
    const byCase = new Map<string, WaitingApprovalStep[]>();
    if (caseIds.length === 0) return byCase;
    const rows = await db
      .select({ caseId: caseTaskLinks.caseId, approval: approvals })
      .from(caseTaskLinks)
      .innerJoin(taskApprovals, eq(taskApprovals.taskId, caseTaskLinks.taskId))
      .innerJoin(approvals, eq(approvals.id, taskApprovals.approvalId))
      .where(and(eq(approvals.companyId, companyId), inArray(caseTaskLinks.caseId, caseIds)))
      .orderBy(asc(approvals.createdAt), asc(approvals.id));
    for (const row of rows) {
      const step: WaitingApprovalStep = {
        approvalId: row.approval.id,
        title: row.approval.title,
        status: row.approval.status as ApprovalStatus,
        decidedBy: toActor(row.approval.decidedByKind, row.approval.decidedById),
        decidedAt: row.approval.decidedAt?.toISOString() ?? null,
        createdAt: row.approval.createdAt.toISOString(),
      };
      const held = byCase.get(row.caseId) ?? [];
      // One approval can cover two of a work item's tasks, and the chain names each step once.
      if (!held.some((other) => other.approvalId === step.approvalId)) held.push(step);
      byCase.set(row.caseId, held);
    }
    return byCase;
  }

  return {
    /**
     * Every work item a person owes, grouped by business function.
     *
     * The groups follow the function order, which is by name. So the queue reads the same way as the rail.
     *
     * Work items under no function come last, in one group of their own. They are real work somebody owes, and
     * dropping them would make the queue disagree with the count beside it.
     *
     * P4.3: the items of each group come back longest wait first, read from `waiting_since`. A work item
     * nothing outside the company holds has no time, so it comes after every item that has one.
     */
    async list(companyId: string): Promise<WaitingQueue> {
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
      const owed = await deps.pipelines.listCases(companyId, { status: "open", owed: true, sort: "waiting" });
      const chain = await chains(
        companyId,
        owed.map((item) => item.id),
      );
      const itemsOf = (rows: Case[]) => rows.map((row) => ({ case: row, chain: chain.get(row.id) ?? [] }));
      const groups: WaitingGroup[] = [];
      for (const row of await listFunctions(db, companyId)) {
        const mine = owed.filter((item) => item.businessFunctionId === row.id);
        if (mine.length === 0) continue;
        groups.push({
          businessFunctionId: row.id,
          businessFunctionName: row.name,
          businessFunctionSlug: row.slug,
          businessFunctionStatus: row.status,
          teamId: row.teamId,
          items: itemsOf(mine),
        });
      }
      const loose = owed.filter((item) => item.businessFunctionId === null);
      if (loose.length > 0) {
        groups.push({ businessFunctionId: null, businessFunctionName: null, businessFunctionSlug: null, businessFunctionStatus: null, teamId: null, items: itemsOf(loose) });
      }
      return { groups };
    },
  };
}

export type WaitingService = ReturnType<typeof createWaitingService>;
