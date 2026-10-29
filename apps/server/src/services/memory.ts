import type { Database } from "@hindsight-os/db";
import type { HindsightBanks, RetainItem } from "@hindsight-os/hindsight-client";
import { deriveAgentScope } from "@hindsight-os/shared";
import type { Logger } from "../log";
import { listAgents, toApiStatus, type AgentRow } from "../repos/agents";
import type { CompanyRow } from "../repos/companies";
import type { TaskRow } from "../repos/tasks";
import { bankIdFor } from "./companies";

export interface MemoryServiceDeps {
  db: Database;
  hindsight: HindsightBanks;
  log: Logger;
}

/**
 * Spec §7a, invisible: recall at run start by the agent's read scope; retain operator comments and verdicts
 * synchronously with the scope tags. A Hindsight failure is logged and never fails the operator's write or the
 * agent's run.
 */
export function createMemoryService(deps: MemoryServiceDeps) {
  const { db, hindsight, log } = deps;

  async function scopeFor(companyId: string, agentId: string) {
    const chart = (await listAgents(db, companyId)).map((a) => ({ id: a.id, slug: a.slug, reportsToAgentId: a.reportsToAgentId, status: toApiStatus(a.status) }));
    return deriveAgentScope(agentId, chart);
  }
  const bank = (company: CompanyRow) => company.hindsightBankId ?? bankIdFor(company.slug);

  return {
    async recallForRun(input: { company: CompanyRow; agent: AgentRow; task: TaskRow | null }): Promise<string[]> {
      const scope = await scopeFor(input.company.id, input.agent.id);
      const groups = [{ tags: scope.readTags, match: "any_strict" as const }];
      const query = [input.task?.title, input.task?.description.slice(0, 500)].filter(Boolean).join("\n");
      if (!query) return [];
      const hits = await hindsight.recall(bank(input.company), { query, tagGroups: groups, maxTokens: 1500 });
      return hits.map((h) => h.text);
    },

    /** Operator feedback on an agent's task: `kind:feedback`, scoped to the agent, its teams, and the company; the task as provenance. */
    async retainFeedback(input: { company: CompanyRow; agent: AgentRow; task: TaskRow; text: string; context: string }): Promise<void> {
      const scope = await scopeFor(input.company.id, input.agent.id);
      const tags = [...scope.readTags, `task:${input.task.identifier}`, "kind:feedback"];
      const item: RetainItem = { content: input.text, tags, scopes: scope.readTags.map((t) => [t]), context: input.context, documentId: null };
      try {
        await hindsight.retain(bank(input.company), [item]);
      } catch (err) {
        log.warn("retain feedback failed", { companyId: input.company.id, taskId: input.task.id, error: err instanceof Error ? err.message : String(err) });
      }
    },

    /**
     * P7: what the supervisor found and did, kept twice over: in the subject agent's scope (so the agent that was
     * corrected recalls it on its next run) and in the supervisor's (so the next supervision starts from the answer).
     * The content is the finding's own sentence plus a structured trailer a reader or a test can parse; the task is
     * nullable because a finding may be about an agent alone.
     */
    async retainFinding(input: { company: CompanyRow; supervisor: AgentRow; subject: AgentRow | null; task: TaskRow | null; finding: { summary: string; cause: string | null; severity: string; resolution: string | null; createdAt: Date } }): Promise<void> {
      const supervisorScope = await scopeFor(input.company.id, input.supervisor.id);
      const subjectScope = input.subject ? await scopeFor(input.company.id, input.subject.id) : null;
      const tags = [...new Set([...supervisorScope.readTags, ...(subjectScope?.readTags ?? []), ...(input.task ? [`task:${input.task.identifier}`] : []), "kind:supervisor"])];
      const trailer = [`task=${input.task?.identifier ?? "-"}`, `agent=${input.subject?.slug ?? "-"}`, `cause=${input.finding.cause ?? "-"}`, `severity=${input.finding.severity}`, `resolution=${input.finding.resolution ?? "-"}`, `at=${input.finding.createdAt.toISOString()}`].join(" | ");
      const item: RetainItem = { content: `${input.finding.summary}\nsupervisor | ${trailer}`, tags, scopes: [...new Set([...supervisorScope.readTags, ...(subjectScope?.readTags ?? [])])].map((t) => [t]), context: `supervisor finding${input.task ? ` on ${input.task.identifier}` : ""}`, documentId: null };
      try {
        await hindsight.retain(bank(input.company), [item]);
      } catch (err) {
        log.warn("retain finding failed", { companyId: input.company.id, taskId: input.task?.id ?? null, error: err instanceof Error ? err.message : String(err) });
      }
    },

    /** P7: what the supervisor found before, for its next supervision run. An explicit query: a company-scope run has no task title to build one from. */
    async recallForSupervision(input: { company: CompanyRow; supervisor: AgentRow; stalls: Array<{ taskIdentifier: string; cause: string }> }): Promise<string[]> {
      const scope = await scopeFor(input.company.id, input.supervisor.id);
      const query = ["what the supervisor found and fixed before", ...input.stalls.map((s) => `${s.taskIdentifier} ${s.cause}`)].join("\n");
      const hits = await hindsight.recall(bank(input.company), { query, tagGroups: [{ tags: ["kind:supervisor"], match: "all_strict" }, { tags: scope.readTags, match: "any_strict" }], maxTokens: 1500 });
      return hits.map((h) => h.text);
    },

  };
}
export type MemoryService = ReturnType<typeof createMemoryService>;
