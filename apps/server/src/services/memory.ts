import { businessFunctions, type Database, type Executor } from "@hindsight-os/db";
import type { HindsightBanks, RetainItem } from "@hindsight-os/hindsight-client";
import { CHARTER_DOCUMENT, MISSION_DOCUMENT, deriveAgentScope, type Lookback, type LookbackRecord } from "@hindsight-os/shared";
import { and, eq } from "drizzle-orm";
import { ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findAgent, listAgents, toApiStatus, type AgentRow } from "../repos/agents";
import { findDeliverableType, findFunction } from "../repos/business-functions";
import { findCompanyById, type CompanyRow } from "../repos/companies";
import type { DocumentRow, RevisionRow } from "../repos/documents";
import { agentRanOnTask } from "../repos/runs";
import { countActivityMarked } from "../repos/task-activity";
import { findTask, type TaskRow } from "../repos/tasks";
import { bankIdFor } from "./companies";
import { identityFieldOf } from "./deliverable-fields";

export interface MemoryServiceDeps {
  db: Database;
  hindsight: HindsightBanks;
  log: Logger;
}

/**
 * Part 5: what kind of event a memory records. The bank and the mental models filter on `kind:<kind>`.
 *
 * `correction` has no caller yet. Task 5.6 writes it.
 */
export type EventKind = "feedback" | "answer" | "verdict" | "review" | "published" | "change" | "result" | "supervisor" | "correction" | "lookback";

/** One event, ready to retain. `retainEvent` adds `kind:<kind>`. */
export interface EventInput {
  company: CompanyRow;
  /** Stable: a second retain with the same id replaces the first. */
  documentId: string;
  kind: EventKind;
  content: string;
  context: string;
  /** The scope and provenance tags. */
  tags: string[];
  /** One consolidation pass per inner list. The default is one pass per tag. */
  scopes?: string[][] | undefined;
  /** Entity labels, such as `competitor:mem0`. */
  entities?: string[] | undefined;
  /** When the event happened, as ISO 8601. The default is now. */
  timestamp?: string | undefined;
}

/** One event about one task. `retainTaskEvent` finds the company, the scope, the team and the entity. */
export interface TaskEventInput {
  companyId: string;
  taskId: string;
  documentId: string;
  kind: EventKind;
  content: string;
  context: string;
  /** Whose scope the event goes into. The default is the agent assigned to the task. */
  agentId?: string | null | undefined;
  timestamp?: string | undefined;
}

/** A body longer than this is cut in a memory. The reason and the start of the text are what an agent learns from. */
const BODY_IN_MEMORY = 2000;
const cut = (text: string, max = BODY_IN_MEMORY) => (text.length > max ? `${text.slice(0, max)}…` : text);

/**
 * Spec §7a and Part 5: recall at run start by the agent's read scope, and retain each event once, with a stable id.
 *
 * Every retain runs after the write commits. A Hindsight failure is logged and never fails the person's write or the
 * agent's run. Nothing here retains a status change alone, a secret or raw tool output.
 */
export function createMemoryService(deps: MemoryServiceDeps) {
  const { db, hindsight, log } = deps;

  async function scopeFor(companyId: string, agentId: string) {
    const chart = (await listAgents(db, companyId)).map((a) => ({ id: a.id, slug: a.slug, reportsToAgentId: a.reportsToAgentId, status: toApiStatus(a.status) }));
    return deriveAgentScope(agentId, chart);
  }
  const bank = (company: CompanyRow) => company.hindsightBankId ?? bankIdFor(company.slug);
  const errorOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

  /** The one retain path. Never throws. */
  async function retainEvent(input: EventInput): Promise<void> {
    const kindTag = `kind:${input.kind}`;
    const tags = [...new Set([...input.tags.filter((t) => !t.startsWith("kind:")), kindTag])];
    const scopes = input.scopes ?? input.tags.filter((t) => !t.startsWith("kind:") && !t.startsWith("task:")).map((t) => [t]);
    const item: RetainItem = {
      content: input.content,
      tags,
      scopes,
      context: input.context,
      documentId: input.documentId,
      ...(input.entities && input.entities.length > 0 ? { entities: input.entities } : {}),
      ...(input.timestamp ? { timestamp: input.timestamp } : {}),
    };
    try {
      await hindsight.retain(bank(input.company), [item]);
    } catch (err) {
      log.warn("retain event failed", { companyId: input.company.id, documentId: input.documentId, kind: input.kind, error: errorOf(err) });
    }
  }

  /** `fn:<function slug>` for a task or document under a function. `team:` names a lead agent's scope. */
  async function teamTagOf(executor: Executor, companyId: string, functionId: string | null): Promise<string[]> {
    if (!functionId) return [];
    const fn = await findFunction(executor, companyId, functionId);
    return fn ? [`fn:${fn.slug}`] : [];
  }

  /** `<identity field>:<value lowercased>` for a deliverable task whose identity field holds a value. */
  async function entityOf(companyId: string, task: TaskRow): Promise<string[]> {
    if (!task.deliverableTypeId) return [];
    const type = await findDeliverableType(db, companyId, task.deliverableTypeId);
    if (!type) return [];
    const field = await identityFieldOf(db, companyId, type);
    const value = field ? task.fields[field] : undefined;
    if (!field || (typeof value !== "string" && typeof value !== "number") || String(value).trim() === "") return [];
    return [`${field}:${String(value).trim().toLowerCase()}`];
  }

  /** The tags, scopes and entities of an event about one task. */
  async function taskTags(company: CompanyRow, task: TaskRow, agentId: string | null) {
    const agentTags = agentId ? (await scopeFor(company.id, agentId)).readTags : ["company"];
    const team = await teamTagOf(db, company.id, task.businessFunctionId);
    const scopeTags = [...new Set([...agentTags, ...team])];
    return { tags: [...scopeTags, `task:${task.identifier}`], scopes: scopeTags.map((t) => [t]), entities: await entityOf(company.id, task) };
  }

  async function retainTaskEvent(input: TaskEventInput): Promise<void> {
    try {
      const [company, task] = await Promise.all([findCompanyById(db, input.companyId), findTask(db, input.companyId, input.taskId)]);
      if (!company || !task) return;
      const assignee = task.assigneeKind === "agent" ? task.assigneeId : null;
      const agentId = input.agentId === undefined ? assignee : input.agentId;
      const agent = agentId ? await findAgent(db, company.id, agentId) : null;
      const { tags, scopes, entities } = await taskTags(company, task, agent?.id ?? null);
      await retainEvent({ company, documentId: input.documentId, kind: input.kind, content: input.content, context: input.context, tags, scopes, entities, timestamp: input.timestamp });
    } catch (err) {
      log.warn("retain event skipped", { companyId: input.companyId, taskId: input.taskId, documentId: input.documentId, error: errorOf(err) });
    }
  }

  return {
    retainEvent,
    retainTaskEvent,

    async recallForRun(input: { company: CompanyRow; agent: AgentRow; task: TaskRow | null }): Promise<string[]> {
      const scope = await scopeFor(input.company.id, input.agent.id);
      const groups = [{ tags: scope.readTags, match: "any_strict" as const }];
      const query = [input.task?.title, input.task?.description.slice(0, 500)].filter(Boolean).join("\n");
      if (!query) return [];
      const hits = await hindsight.recall(bank(input.company), { query, tagGroups: groups, maxTokens: 1500 });
      return hits.map((h) => h.text);
    },

    /**
     * Part 5, Task 5.3: an agent's look-back, `lookback:<task id>:<agent id>`, in the agent's own scope.
     *
     * The agent may look back only on a task it worked or filed. It worked a task it holds, or one it ran on.
     * A Hindsight failure is logged and the agent still gets its answer.
     */
    async recordLookback(companyId: string, agentId: string, input: LookbackRecord): Promise<Lookback> {
      const task = await findTask(db, companyId, input.taskId);
      if (!task) throw new NotFoundError("Task not found", { taskId: input.taskId });
      const holds = task.assigneeKind === "agent" && task.assigneeId === agentId;
      const filed = task.createdByKind === "agent" && task.createdById === agentId;
      if (!holds && !filed && !(await agentRanOnTask(db, companyId, task.id, agentId))) {
        throw new ForbiddenError("You can look back only on a task you worked or filed.", { code: "not_your_task", taskId: task.id });
      }
      const agent = await findAgent(db, companyId, agentId);
      const documentId = `lookback:${task.id}:${agentId}`;
      const content = [
        `Look-back on ${task.identifier} (${task.title}) by ${agent?.name ?? "an agent"}.`,
        `What went wrong: ${cut(input.whatWentWrong)}`,
        `Why: ${cut(input.why)}`,
        `Next time: ${cut(input.nextTime)}`,
      ].join("\n");
      await retainTaskEvent({ companyId, taskId: task.id, agentId, documentId, kind: "lookback", content, context: `look-back on ${task.identifier}` });
      return { taskId: task.id, documentId };
    },

    /**
     * A deliverable went out: `deliverable:<task id>:v<n>`, where n counts the times this task went out.
     *
     * The content is the task's title, its fields and its resolution. It runs after the commit, so the count
     * includes this send-out.
     */
    async retainPublished(companyId: string, taskId: string): Promise<void> {
      try {
        const task = await findTask(db, companyId, taskId);
        if (!task) return;
        const n = Math.max(1, await countActivityMarked(db, companyId, taskId, "sentOut"));
        const fields = Object.entries(task.fields)
          .filter(([, value]) => value !== null && value !== undefined && value !== "")
          .map(([name, value]) => `${name}: ${typeof value === "string" ? cut(value, 500) : JSON.stringify(value)}`);
        const content = [`${task.identifier} went out: ${task.title}`, ...fields, ...(task.resolution ? ["", cut(task.resolution)] : [])].join("\n");
        await retainTaskEvent({ companyId, taskId, documentId: `deliverable:${taskId}:v${n}`, kind: "published", content, context: `deliverable ${task.identifier} went out (version ${n})` });
      } catch (err) {
        log.warn("retain published skipped", { companyId, taskId, error: errorOf(err) });
      }
    },

    /**
     * A mission or charter changed: `change:<document id>:r<revision>`, with the reason.
     *
     * Revision 1 is the text the install wrote, so it is not a change. Any other document is not a change either.
     */
    async retainChange(doc: DocumentRow, revision: RevisionRow): Promise<void> {
      try {
        if (revision.revisionNumber <= 1) return;
        const mission = doc.key === MISSION_DOCUMENT.key && (doc.ownerKind === "pipeline" || doc.ownerKind === "company");
        const charter = doc.key === CHARTER_DOCUMENT.key && doc.ownerKind === "agent";
        if (!mission && !charter) return;
        const company = await findCompanyById(db, doc.companyId);
        if (!company) return;
        let tags = ["company"];
        if (doc.ownerKind === "pipeline") {
          const fns = await db.select({ slug: businessFunctions.slug }).from(businessFunctions).where(and(eq(businessFunctions.companyId, doc.companyId), eq(businessFunctions.pipelineId, doc.ownerId)));
          tags = [...tags, ...fns.map((fn) => `fn:${fn.slug}`)];
        } else if (doc.ownerKind === "agent") {
          const agent = await findAgent(db, doc.companyId, doc.ownerId);
          if (!agent) return;
          const fns = agent.teamId ? await db.select({ slug: businessFunctions.slug }).from(businessFunctions).where(and(eq(businessFunctions.companyId, doc.companyId), eq(businessFunctions.teamId, agent.teamId))) : [];
          tags = [...new Set([...(await scopeFor(doc.companyId, agent.id)).readTags, ...fns.map((fn) => `fn:${fn.slug}`)])];
        }
        const reason = revision.summary?.trim() ? revision.summary.trim() : "No reason was given.";
        const content = [`${doc.title} changed (revision ${revision.revisionNumber}).`, `Reason: ${reason}`, "", cut(revision.body)].join("\n");
        await retainEvent({ company, documentId: `change:${doc.id}:r${revision.revisionNumber}`, kind: "change", content, context: `${doc.title} revision ${revision.revisionNumber}`, tags, timestamp: revision.createdAt.toISOString() });
      } catch (err) {
        log.warn("retain change skipped", { companyId: doc.companyId, documentId: doc.id, error: errorOf(err) });
      }
    },

    /**
     * A reading for a deliverable: `reading:<fact id>`. The content names the measure, the value, the read time and
     * the deliverable's choices, so "What works" can tie a number to the choices behind it.
     */
    async retainReading(input: { companyId: string; fact: { id: string; taskId: string | null; value: number | string; readAt: string; dimensions: Record<string, string> }; measure: { key: string; name: string; unit: string | null }; agentId: string | null }): Promise<void> {
      if (!input.fact.taskId) return;
      const task = await findTask(db, input.companyId, input.fact.taskId).catch(() => null);
      if (!task) return;
      const unit = input.measure.unit ? ` ${input.measure.unit}` : "";
      const choices = Object.entries(input.fact.dimensions).map(([name, value]) => `${name}: ${value}`);
      const content = [
        `${input.measure.name} for ${task.identifier} (${task.title}): ${input.fact.value}${unit}, read at ${input.fact.readAt}.`,
        ...(choices.length > 0 ? ["Choices of this deliverable:", ...choices] : []),
      ].join("\n");
      await retainTaskEvent({ companyId: input.companyId, taskId: task.id, agentId: input.agentId, documentId: `reading:${input.fact.id}`, kind: "result", content, context: `reading of ${input.measure.key} for ${task.identifier}`, timestamp: input.fact.readAt });
    },

    /**
     * P7: what the supervisor found and did, kept twice over: in the subject agent's scope (so the agent that was
     * corrected recalls it on its next run) and in the supervisor's (so the next supervision starts from the answer).
     * The content is the finding's own sentence plus a structured trailer a reader or a test can parse; the task is
     * nullable because a finding may be about an agent alone.
     */
    async retainFinding(input: { company: CompanyRow; supervisor: AgentRow; subject: AgentRow | null; task: TaskRow | null; finding: { id: string; summary: string; cause: string | null; severity: string; resolution: string | null; createdAt: Date } }): Promise<void> {
      try {
        const supervisorScope = await scopeFor(input.company.id, input.supervisor.id);
        const subjectScope = input.subject ? await scopeFor(input.company.id, input.subject.id) : null;
        const team = input.task ? await teamTagOf(db, input.company.id, input.task.businessFunctionId) : [];
        const scopeTags = [...new Set([...supervisorScope.readTags, ...(subjectScope?.readTags ?? []), ...team])];
        const tags = [...scopeTags, ...(input.task ? [`task:${input.task.identifier}`] : [])];
        const trailer = [`task=${input.task?.identifier ?? "-"}`, `agent=${input.subject?.slug ?? "-"}`, `cause=${input.finding.cause ?? "-"}`, `severity=${input.finding.severity}`, `resolution=${input.finding.resolution ?? "-"}`, `at=${input.finding.createdAt.toISOString()}`].join(" | ");
        await retainEvent({
          company: input.company,
          documentId: `finding:${input.finding.id}`,
          kind: "supervisor",
          content: `${input.finding.summary}\nsupervisor | ${trailer}`,
          context: `supervisor finding${input.task ? ` on ${input.task.identifier}` : ""}`,
          tags,
          scopes: scopeTags.map((t) => [t]),
          entities: input.task ? await entityOf(input.company.id, input.task) : [],
        });
      } catch (err) {
        log.warn("retain finding failed", { companyId: input.company.id, taskId: input.task?.id ?? null, error: errorOf(err) });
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
