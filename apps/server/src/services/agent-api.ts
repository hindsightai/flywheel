import type { Database } from "@hindsight-os/db";
import type { AgentInbox, AgentMe } from "@hindsight-os/shared";
import type { Principal } from "../auth/current-actor";
import { NotFoundError } from "../errors";
import { findAgent } from "../repos/agents";
import { findCheckout } from "../repos/checkouts";
import { listOpenBlockersForTask } from "../repos/task-relations";
import { countOpenChildren, listAssignedTasksForAgent, toTaskSummary } from "../repos/tasks";

type AgentPrincipal = Extract<Principal, { kind: "agent" }>;

/** The agent's own views (grows in Task 7 with checkout and queued comments). */
export function createAgentApiService(deps: { db: Database }) {
  const { db } = deps;
  return {
    async me(p: AgentPrincipal): Promise<AgentMe> {
      const agent = await findAgent(db, p.companyId, p.agentId);
      if (!agent) throw new NotFoundError("Agent not found", { agentId: p.agentId });
      return { id: agent.id, companyId: agent.companyId, slug: agent.slug, name: agent.name, title: agent.title, charter: agent.charter, status: agent.status, runId: p.runId, taskId: p.taskId, claims: p.claims };
    },
    /** Paperclip inbox-lite: assigned, status in (todo, in_progress), newest first; `blocked` has no status here, the reason carries it. */
    async inbox(p: AgentPrincipal): Promise<AgentInbox> {
      const rows = await listAssignedTasksForAgent(db, p.companyId, p.agentId, ["in_progress", "todo"]);
      const items: AgentInbox["items"] = [];
      for (const row of rows) {
        const [openChildren, blockers, checkout] = await Promise.all([countOpenChildren(db, p.companyId, row.id), listOpenBlockersForTask(db, p.companyId, row.id), findCheckout(db, row.id)]);
        const task = toTaskSummary(row);
        items.push({
          task,
          blockedReason: task.blockedReason,
          checkedOutByMe: checkout?.agentId === p.agentId,
          openChildren,
          openBlockers: blockers.map((b) => b.identifier),
        });
      }
      return { items };
    },
  };
}
export type AgentApiService = ReturnType<typeof createAgentApiService>;
