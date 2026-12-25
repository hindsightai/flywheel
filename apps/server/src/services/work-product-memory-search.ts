import {
  agents,
  businessFunctions,
  deliverableTypes,
  documentRevisions,
  pipelineStages,
  pipelines,
  tasks,
  teams,
  workProductMemoryCases as cases,
  workProductMemoryBanks as bindings,
  workProducts,
  type Database,
  type Executor,
} from "@hindsightai/db";
import {
  Id,
  type FindSimilarWorkInput,
  type FindSimilarWorkResult,
  type SimilarWorkSource,
  type WorkMemoryCoverage,
} from "@hindsightai/shared";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { AgentPrincipal } from "../auth/current-actor";
import { ForbiddenError, NotFoundError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { functionIdOfTask, leadOfFunction } from "../repos/function-of-task";
import type { OrganizationBank } from "../slots/banks";
import type { TeamBanks } from "./team-banks";
import { requireWorkMemoryBank, WorkMemoryProviderChanged } from "./work-product-memory-bank";
import { getWorkMemoryPolicy, isWorkMemoryCurrent } from "./work-product-memory";

type Principal = AgentPrincipal & { runId: string };
type Case = typeof cases.$inferSelect;
const denied = () => new ForbiddenError("This search requires an active assignment as lead, stage owner or a specialist delegated by the lead.");

export async function authorizedWorkAssignment(tx: Executor, principal: Principal) {
  const { companyId, taskId, agentId } = principal;
  if (!taskId) throw denied();
  const [task] = await tx
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, agentId)));
  if (!task || task.status === "done" || task.status === "cancelled") throw denied();
  const functionId = await functionIdOfTask(tx, companyId, taskId);
  if (!functionId) throw denied();
  const [fn] = await tx
    .select({ teamId: businessFunctions.teamId, pipelineId: businessFunctions.pipelineId })
    .from(businessFunctions)
    .innerJoin(agents, and(eq(agents.teamId, businessFunctions.teamId), eq(agents.companyId, companyId), eq(agents.id, agentId)))
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId)));
  if (!fn) throw denied();
  const leadId = await leadOfFunction(tx, companyId, functionId);
  const lead = leadId === agentId;
  const delegated = !task.workProductId && !task.conversationAgentId && task.status === "in_progress" &&
    task.businessFunctionId === functionId && task.createdByKind === "agent" && !!leadId && task.createdById === leadId;
  if (task.workProductId) {
    const [work] = await tx
      .select({ stageId: workProducts.stageId })
      .from(workProducts)
      .where(
        and(
          eq(workProducts.id, task.workProductId),
          eq(workProducts.companyId, companyId),
          eq(workProducts.businessFunctionId, functionId),
        ),
      );
    if (!work || (!lead && work.stageId !== task.workProductStageId)) throw denied();
  }
  if (!lead && !delegated) {
    const [stage] = await tx
      .select({ id: pipelineStages.id })
      .from(pipelineStages)
      .innerJoin(pipelines, eq(pipelines.id, pipelineStages.pipelineId))
      .where(
        and(
          eq(pipelineStages.ownerAgentId, agentId),
          eq(pipelines.companyId, companyId),
          task.workProductStageId ? eq(pipelineStages.id, task.workProductStageId) : undefined,
          or(
            eq(pipelines.businessFunctionId, functionId),
            fn.pipelineId ? eq(pipelines.id, fn.pipelineId) : undefined,
            inArray(
              pipelines.id,
              tx
                .select({ id: deliverableTypes.pipelineId })
                .from(deliverableTypes)
                .where(eq(deliverableTypes.businessFunctionId, functionId)),
            ),
          ),
        ),
      )
      .limit(1);
    if (!stage) throw denied();
  }
  return { companyId, teamId: fn.teamId, functionId, currentWorkProductId: task.workProductId, task, lead };
}

type Scope = Awaited<ReturnType<typeof authorizedWorkAssignment>>;
const sourcePath = (id: string) => `/api/v1/agents/me/similar-work/${id}`;
function matchOf(row: Case) {
  if (!row.summary || !row.sourceDate || !row.outcome) return null;
  return {
    workProductId: row.workProductId,
    workType: row.typeKey,
    title: row.title,
    outcome: row.outcome,
    date: row.sourceDate.toISOString(),
    passage: [row.summary.problem, row.summary.details, row.summary.observedOutcome].filter(Boolean).join(" ").slice(0, 1000),
    sourceUrl: sourcePath(row.workProductId),
  };
}

// Each filtered Recall response has its own ranking. Interleave equal ranks across dispositions.
function rankedWorkIds(lists: { documentId: string }[][]) {
  const ids = new Set<string>();
  const length = Math.max(0, ...lists.map((list) => list.length));
  for (let rank = 0; rank < length; rank++) {
    for (const list of lists) {
      const documentId = list[rank]?.documentId;
      if (!documentId?.startsWith("work_product:")) continue;
      const id = Id.safeParse(documentId.slice("work_product:".length));
      if (id.success) ids.add(id.data);
    }
  }
  return [...ids];
}

export function createWorkProductMemorySearch(db: Database, banks: Pick<TeamBanks, "existing">) {
  async function coverage(companyId: string, functionId: string, typeId?: string): Promise<WorkMemoryCoverage> {
    const [row] = await db
      .select({
        eligible: sql<number>`count(*)::int`,
        teamId: sql<string | null>`min(${cases.teamId}::text)`,
        providerFingerprint: sql<string | null>`max(${bindings.providerFingerprint})`,
        pending: sql<number>`count(*) filter (where ${cases.status} <> 'delivered' or ${cases.desiredRevision} <> ${cases.acknowledgedRevision})::int`,
        lastUpdatedAt: sql<string | null>`max(${cases.deliveredAt})`,
      })
      .from(cases)
      .leftJoin(bindings, and(eq(bindings.companyId, cases.companyId), eq(bindings.bankId, cases.bankId)))
      .innerJoin(workProducts, and(eq(cases.workProductId, workProducts.id), eq(cases.businessFunctionId, workProducts.businessFunctionId)))
      .innerJoin(businessFunctions, and(eq(businessFunctions.id, cases.businessFunctionId), eq(businessFunctions.teamId, cases.teamId)))
      .innerJoin(teams, and(eq(teams.id, cases.teamId), eq(teams.hindsightBankId, cases.bankId)))
      .innerJoin(deliverableTypes, and(eq(deliverableTypes.id, workProducts.typeId), eq(deliverableTypes.id, cases.typeId)))
      .where(
        and(
          eq(cases.companyId, companyId),
          eq(cases.businessFunctionId, functionId),
          typeId ? eq(cases.typeId, typeId) : undefined,
          or(eq(cases.desiredOperation, "retain"), eq(cases.status, "pending_evidence")),
        ),
      );
    if (row?.teamId && row.providerFingerprint) {
      try {
        const bank = await target({ companyId, teamId: row.teamId });
        if (bank?.providerFingerprint !== row.providerFingerprint)
          return { eligible: row.eligible, pending: row.eligible, lastUpdatedAt: null };
      } catch {
        return { eligible: row.eligible, pending: row.eligible, lastUpdatedAt: null };
      }
    }
    return {
      eligible: row?.eligible ?? 0,
      pending: row?.pending ?? 0,
      lastUpdatedAt: row?.lastUpdatedAt ? new Date(row.lastUpdatedAt).toISOString() : null,
    };
  }
  const empty: WorkMemoryCoverage = { eligible: 0, pending: 0, lastUpdatedAt: null };
  async function readable(tx: Executor, scope: Scope, bankId: string | null, ids: string[]) {
    if (!ids.length) return new Map<string, Case>();
    const rows = await tx
      .select({ row: cases })
      .from(cases)
      .innerJoin(teams, and(eq(teams.id, cases.teamId), eq(teams.hindsightBankId, cases.bankId)))
      .where(
        and(
          eq(cases.companyId, scope.companyId),
          eq(cases.businessFunctionId, scope.functionId),
          eq(cases.teamId, scope.teamId),
          bankId ? eq(cases.bankId, bankId) : undefined,
          eq(cases.desiredOperation, "retain"),
          eq(cases.status, "delivered"),
          eq(cases.acknowledgedRevision, cases.desiredRevision),
          inArray(cases.workProductId, ids),
        ),
      );
    return new Map(rows.map(({ row }) => [row.workProductId, row]));
  }
  async function target(scope: Pick<Scope, "companyId" | "teamId">) {
    const company = await findCompanyById(db, scope.companyId);
    return company && banks.existing(company, scope.teamId);
  }
  async function find(p: Principal, input: FindSimilarWorkInput): Promise<FindSimilarWorkResult> {
    const scope = await authorizedWorkAssignment(db, p);
    const types = await db
      .select({ id: deliverableTypes.id })
      .from(deliverableTypes)
      .where(
        and(
          eq(deliverableTypes.companyId, scope.companyId),
          eq(deliverableTypes.businessFunctionId, scope.functionId),
          input.workType ? eq(deliverableTypes.key, input.workType) : undefined,
        ),
      );
    if (!types.length) return { state: "disabled", matches: [], coverage: empty };
    const policies = await Promise.all(types.map((type) => getWorkMemoryPolicy(db, scope.companyId, type.id)));
    const missingMapping = policies.some((policy) => policy.missingStageIds.length > 0);
    const counts = await coverage(scope.companyId, scope.functionId, input.workType ? types[0]?.id : undefined);
    const tags = ["kind:work_product", `team:${scope.teamId}`, `business_function:${scope.functionId}`];
    if (input.workType) tags.push(`work_product_type:${input.workType}`);
    let ids: string[], bank: OrganizationBank;
    try {
      const destination = await target(scope);
      if (!destination) return { state: "incomplete_coverage", coverage: counts, matches: [] };
      bank = destination;
      await requireWorkMemoryBank(db, scope.companyId, bank);
      const outcomes = input.outcomes?.length ? [...new Set(input.outcomes)] : [null];
      ids = rankedWorkIds(
        await Promise.all(
          outcomes.map((outcome) =>
            bank.hindsight.recallDocuments({
              bankId: bank.bankId,
              query: input.description,
              tags: outcome ? [...tags, `outcome:${outcome}`] : tags,
              maxTokens: 4096,
            }),
          ),
        ),
      );
    } catch (error) {
      return {
        state: "provider_unavailable",
        matches: [],
        coverage: error instanceof WorkMemoryProviderChanged ? { ...counts, pending: counts.eligible, lastUpdatedAt: null } : counts,
      };
    }
    const candidates = await readable(db, scope, bank.bankId, ids);
    const eligible = ids.filter((id) => candidates.has(id) && id !== scope.currentWorkProductId);
    const revisions = new Map<string, string | null>();
    let stale = false;
    const unavailable: FindSimilarWorkResult = { state: "provider_unavailable", matches: [], coverage: counts };
    // Read immutable document identities in small groups. A stale hit cannot displace a later usable case.
    for (let offset = 0; ; offset += 5) {
      const group = eligible.slice(offset, offset + 5);
      try {
        const verified = await Promise.all(
          group.map((id) => bank.hindsight.getDocumentRevision({ bankId: bank.bankId, documentId: `work_product:${id}` })),
        );
        for (const [index, id] of group.entries()) revisions.set(id, verified[index]?.revision ?? null);
      } catch {
        return unavailable;
      }
      const result = await db.transaction(
        async (tx) => {
          const current = await authorizedWorkAssignment(tx, p);
          if (current.functionId !== scope.functionId || current.teamId !== scope.teamId) throw denied();
          const rows = await readable(tx, current, bank.bankId, [...revisions.keys()]);
          const matches: FindSimilarWorkResult["matches"] = [];
          for (const [id, revision] of revisions) {
            const row = rows.get(id);
            if (
              !row ||
              id === current.currentWorkProductId ||
              (input.workType && row.typeKey !== input.workType) ||
              (input.outcomes && (!row.outcome || !input.outcomes.includes(row.outcome)))
            ) {
              revisions.delete(id);
              continue;
            }
            const match = matchOf(row);
            if (match && revision === String(row.desiredRevision) && (await isWorkMemoryCurrent(tx, row))) matches.push(match);
            else {
              revisions.delete(id);
              stale = true;
            }
            if (matches.length === 5) break;
          }
          const state: FindSimilarWorkResult["state"] =
            counts.pending || missingMapping || stale ? "incomplete_coverage" : matches.length ? "matches" : "no_match";
          return { state, matches, coverage: counts };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
      if (result.matches.length === 5 || offset + 5 >= eligible.length) return result;
    }
  }
  async function open(p: Principal, id: string): Promise<SimilarWorkSource> {
    const missing = () => new NotFoundError("This work source is unavailable.");
    if (!Id.safeParse(id).success) throw missing();
    const initial = await authorizedWorkAssignment(db, p);
    const bank = await target(initial);
    if (!bank) throw missing();
    try {
      await requireWorkMemoryBank(db, initial.companyId, bank);
    } catch (error) {
      if (error instanceof WorkMemoryProviderChanged) throw missing();
      throw error;
    }
    return db.transaction(
      async (tx) => {
        const scope = await authorizedWorkAssignment(tx, p);
        if (scope.functionId !== initial.functionId || scope.teamId !== initial.teamId) throw missing();
        const row = (await readable(tx, scope, bank.bankId, [id])).get(id);
        const match = row && matchOf(row);
        if (!row || !match || !row.summary || !(await isWorkMemoryCurrent(tx, row))) throw missing();
        // isWorkMemoryCurrent rechecked the exact report and its citations in this snapshot.
        const [lookback] = row.lookbackRevisionId ? await tx
          .select({ body: documentRevisions.body }).from(documentRevisions)
          .innerJoin(businessFunctions, eq(businessFunctions.companyId, documentRevisions.companyId))
          .where(and(eq(documentRevisions.companyId, scope.companyId), eq(documentRevisions.id, row.lookbackRevisionId),
            eq(businessFunctions.id, scope.functionId), sql`${businessFunctions.lookbacksEnabled} is not false`)) : [];
        const content = [row.summary.problem, row.summary.details, row.summary.observedOutcome,
          ...(lookback ? ["Historical findings (current methods take precedence)", lookback.body] : []),
        ].filter(Boolean).join("\n\n");
        if (!row.sourceRevisionId) {
          return {
            ...match, content,
            sourceRevisionId: null, dispositionSources: row.receiptRefs,
            original: { documentId: null, revisionNumber: null, revisionUrl: `/api/v1/companies/${scope.companyId}/work-products/${id}` },
            canonicalUrl: null,
          };
        }
        // The original is the exact authorized evidence revision. A separate shareable account points only to its own document.
        const [source] = await tx
          .select({ documentId: documentRevisions.documentId, revisionNumber: documentRevisions.revisionNumber })
          .from(documentRevisions)
          .where(and(eq(documentRevisions.companyId, scope.companyId), eq(documentRevisions.id, row.sourceRevisionId)));
        if (!source) throw missing();
        return {
          ...match,
          content,
          sourceRevisionId: row.sourceRevisionId,
          dispositionSources: row.receiptRefs,
          original: {
            ...source,
            revisionUrl: `/api/v1/companies/${scope.companyId}/documents/${source.documentId}/revisions/${source.revisionNumber}`,
          },
          canonicalUrl: row.canonicalUrl,
        };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }
  return { find, open, coverage };
}
