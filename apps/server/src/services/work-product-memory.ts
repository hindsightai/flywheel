import { terminalDescription, terminalReadings, shareableStopReason } from "./terminal-work-account";
import { canAttachLookback } from "./legacy-lookback-identity";
import { isDeepStrictEqual } from "node:util";
import {
  legacyLookbackDocuments,
  deliverableTypes,
  documentRevisions,
  documents,
  newId,
  tasks,
  workProductMemoryCases as cases,
  workProducts,
  allWorkProductLookbacks as workProductLookbacks,
  type Executor,
} from "@hindsight-os/db";
import { ApprovePayload, SubmitWorkMemory, WorkMemoryPolicy, WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsight-os/shared";
import { getViewSelectedFields, and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { lookbackEvidence } from "./lookback-evidence";
import { feedbackCitation } from "./feedback-decisions";
import { createPersonNotes } from "./person-notes";
import { isTerminal } from "../repos/work-products";
import { graphOf, typeOf } from "./stage-graph";
import {
  accountSource,
  commissioning,
  disabledPolicy,
  disposition,
  memoryContext,
  publicAuthoringTask,
  premiseFingerprint,
  type MemoryRow,
} from "./work-product-memory-evidence";

type Context = NonNullable<Awaited<ReturnType<typeof memoryContext>>>;
type Account = Pick<
  MemoryRow,
  "summary" | "sourceRevisionId" | "sourceDate" | "sourceFingerprint" | "nominationReason" | "approvalId" | "authorId"
>;
type Binding = { companyId: string; workProductId: string; actorId: string; isLead: boolean };

async function missingStages(tx: Executor, type: Context["type"], policy: WorkMemoryPolicy) {
  const graph = await graphOf(tx, type);
  const terminalIds = new Set(graph?.stages.filter((s) => isTerminal(graph, s)).map((s) => s.id));
  return policy.terminals.map((t) => t.stageId).filter((id) => !terminalIds.has(id));
}

export async function getWorkMemoryPolicy(tx: Executor, companyId: string, typeId: string) {
  const type = await typeOf(tx, companyId, typeId);
  const policy = type.workMemoryPolicy ?? disabledPolicy;
  return { policy, missingStageIds: await missingStages(tx, type, policy) };
}

export async function setWorkMemoryPolicyWithin(tx: Executor, companyId: string, typeId: string, input: WorkMemoryPolicy) {
  const policy = WorkMemoryPolicy.parse(input);
  const type = await typeOf(tx, companyId, typeId);
  if ((await missingStages(tx, type, policy)).length) throw new ValidationError("Choose terminal stages of this installed type.");
  await tx
    .update(deliverableTypes)
    .set({ workMemoryPolicy: policy })
    .where(and(eq(deliverableTypes.id, typeId), eq(deliverableTypes.companyId, companyId)));
  // A policy edit revalidates cases already captured. It never enumerates historical products.
  const existing = await tx.selectDistinct({ workId: cases.workProductId }).from(cases).where(eq(cases.typeId, typeId));
  for (const r of existing) await refreshWorkMemoryWithin(tx, r.workId);
  return policy;
}

const empty: Account = {
  summary: null,
  authorId: null,
  approvalId: null,
  nominationReason: null,
  sourceRevisionId: null,
  sourceDate: null,
  sourceFingerprint: null,
};
const keyFor = (ctx: Context, outcome: string | null, completed = ctx.work.closedAt ?? ctx.work.sentOutAt) =>
  [premiseFingerprint(ctx), outcome ?? "open", completed?.toISOString() ?? "open"].join(":");

/** Only the release receipt can authorize a URL for the bank, including URLs in a passage. */
function safeExcerpt(text: string) {
  return !/(?:[a-z][a-z\d+.-]*:\/\/|\bmailto:|\bwww\.|\]\(\s*(?:\/|#))/i.test(text);
}

async function validAccount(tx: Executor, ctx: Context, account: Account, outcome: string) {
  if (!account.sourceRevisionId || !account.summary || account.sourceFingerprint !== keyFor(ctx, outcome)) return false;
  const source = await accountSource(tx, ctx, account.sourceRevisionId);
  const excerpts = Object.values(account.summary);
  if (!source || !excerpts.every((excerpt) => safeExcerpt(excerpt) && source.rev.body.includes(excerpt))) return false;
  if (outcome === "committed" && ctx.type.workMemoryPolicy?.commitmentDecisionKey) {
    const request = await commissioning(tx, ctx, ctx.type.workMemoryPolicy.commitmentDecisionKey);
    const payload = ApprovePayload.safeParse(request?.payload).data;
    if (!payload) return false;
    if (payload.revisionId && payload.revisionId !== source.rev.id) {
      const approved = await accountSource(tx, ctx, payload.revisionId);
      if (!approved || !excerpts.every((excerpt) => approved.rev.body.includes(excerpt))) return false;
    }
    const subject = payload.subject?.kind === "document" ? payload.subject : null;
    if (
      subject &&
      (!excerpts.every((excerpt) => subject.body.includes(excerpt)) ||
        (subject.documentId && source.doc.key === WORK_PRODUCT_DELIVERABLE_KEY && source.doc.id !== subject.documentId))
    )
      return false;
  }
  return true;
}

// Every terminal transition can support a receipt. Additional claims require their own evidence.
async function terminalAccount(tx: Executor, ctx: Context) {
  const date = ctx.outcome.completedAt ? new Date(ctx.outcome.completedAt) : ctx.work.closedAt ?? ctx.work.sentOutAt;
  if (!date) return null;
  const candidate = !ctx.work.stopReason ? await disposition(tx, ctx) : null;
  const proof = candidate?.verified && candidate.receiptRefs.some(ref => ref.kind !== "closure") ? candidate : null;
  const outcome = ctx.work.stopReason ? "stopped" : ctx.outcome.publicationExpected ? ctx.outcome.status : proof?.outcome ?? ctx.outcome.status;
  const title = (await publicAuthoringTask(tx, ctx, ctx.work.createdByTaskId, null)) ? ctx.work.title : ctx.type.label;
  const description = await terminalDescription(tx, ctx);
  const readings = await terminalReadings(tx, ctx);
  const reason = (!ctx.type.workMemoryPolicy || ctx.type.workMemoryPolicy.mode === "all") ? await shareableStopReason(tx, ctx) : null;
  const evidence = proof && "description" in proof ? proof.description : "";
  const datedStatus = ctx.work.stopReason ? "The team stopped this work"
    : outcome === "handed_over" ? "The team handed over the work"
    : outcome === "completed" ? "The team completed the work"
    : "The team recorded the outcome as " + outcome;
  const status = datedStatus + " on " + date.toISOString().slice(0, 10) + ".";
  const observed = [status, reason, evidence, ...readings.map(r => r.text)].filter(Boolean).join("\n");
  return {
    ...empty,
    sourceRevisionId: description?.revision.id ?? null,
    sourceFingerprint: description ? (description.authored ? "terminal-narrative" : "terminal-account") : evidence || reason ? "terminal-evidence" : null,
    authorId: description?.revision.authorId ?? null,
    canonicalUrl: proof?.verified ? proof.url : null,
    sourceDate: date,
    outcome,
    summary: { problem: title, details: description?.details ?? ctx.type.label, observedOutcome: observed },
    receiptRefs: [...(proof?.verified ? proof.receiptRefs : [{ kind: "closure" as const, id: ctx.work.id, at: date.toISOString() }]), ...readings.map(({ id, at }) => ({ kind: "fact" as const, id, at }))],
  };
}

async function findingRevision(tx: Executor, ctx: Context) {
  const reports = await tx
    .select({ receipt: getViewSelectedFields(workProductLookbacks) })
    .from(workProductLookbacks)
    .leftJoin(legacyLookbackDocuments, eq(legacyLookbackDocuments.workProductId, workProductLookbacks.workProductId))
    .where(
      and(
        eq(workProductLookbacks.companyId, ctx.work.companyId),
        eq(workProductLookbacks.workProductId, ctx.work.id),
        eq(workProductLookbacks.businessFunctionId, ctx.work.businessFunctionId),
        eq(workProductLookbacks.teamId, ctx.team.id),
        isNull(workProductLookbacks.retiredReason),
        eq(workProductLookbacks.disposition, "finding"),
      ),
    ).orderBy(
      desc(sql`coalesce(${legacyLookbackDocuments.status} <> 'retired' and ${legacyLookbackDocuments.reportRevisionId} = ${workProductLookbacks.reportRevisionId}, false)`),
      desc(sql`${workProductLookbacks.retentionStatus} = 'pending'`),
      asc(sql`case when ${workProductLookbacks.retentionStatus} = 'pending' then ${workProductLookbacks.generation} end`),
      desc(workProductLookbacks.generation),
    );
  // Deliver earlier pending findings first. A revoked citation cannot block a later verifiable report.
  for (const { receipt } of reports) {
    if (!receipt.reportRevisionId || !(await canAttachLookback(tx, { ...receipt, reportRevisionId: receipt.reportRevisionId }, ctx.team.hindsightBankId))) continue;
    const evidence = await lookbackEvidence(tx, receipt);
    const allowed = new Set(evidence.sourceRefs);
    const refs = new Set(receipt.findings.flatMap(f => f.sourceRefs));
    for (const ref of refs) {
      if (!allowed.has(ref) && await feedbackCitation(tx, createPersonNotes({ db: tx }), receipt, ref)) allowed.add(ref);
    }
    if ([...refs].every(ref => allowed.has(ref))) return receipt.reportRevisionId;
  }
  return null;
}

export async function isWorkMemoryCurrent(tx: Executor, row: MemoryRow): Promise<boolean> {
  if (row.desiredOperation !== "retain" || !row.outcome) return false;
  const ctx = await memoryContext(tx, row.workProductId);
  if (
    !ctx ||
    ctx.team.id !== row.teamId ||
    ctx.team.hindsightBankId !== row.bankId ||
    ctx.work.businessFunctionId !== row.businessFunctionId ||
    ctx.type.id !== row.typeId ||
    ctx.type.key !== row.typeKey
  )
    return false;
  if (row.lookbackRevisionId !== (await findingRevision(tx, ctx))) return false;
  if (!row.sourceRevisionId || ["terminal-account", "terminal-narrative"].includes(row.sourceFingerprint ?? "")) {
    const minimal = await terminalAccount(tx, ctx);
    return (
      !!minimal &&
      row.sourceRevisionId === minimal.sourceRevisionId &&
      row.outcome === minimal.outcome &&
      row.canonicalUrl === minimal.canonicalUrl &&
      isDeepStrictEqual(row.summary, minimal.summary) &&
      isDeepStrictEqual(row.receiptRefs, minimal.receiptRefs)
    );
  }
  const policy = ctx.type.workMemoryPolicy;
  if (!policy || (policy.mode === "exceptions" && !row.nominationReason)) return false;
  const state = await disposition(tx, ctx);
  return (
    !!state?.verified &&
    state.outcome === row.outcome &&
    state.url === row.canonicalUrl &&
    isDeepStrictEqual([...state.receiptRefs, ...(await terminalReadings(tx, ctx)).map(({ id, at }) => ({kind: "fact", id, at}))], row.receiptRefs) &&
    (!state.approvalId || state.approvalId === row.approvalId) &&
    (await validAccount(tx, ctx, row, state.outcome))
  );
}

async function withdraw(tx: Executor, row: MemoryRow) {
  if (row.desiredOperation === "remove" && !row.sourceRevisionId && row.status !== "pending_evidence") return;
  await tx
    .update(cases)
    .set({
      ...empty,
      candidateAccount: null,
      lookbackRevisionId: null,
      title: "",
      outcome: null,
      canonicalUrl: null,
      receiptRefs: [],
      desiredOperation: "remove",
      desiredRevision: row.desiredRevision + 1,
      status: "queued",
      nextDeliveryAt: new Date(),
      lastDeliveryError: null,
    })
    .where(eq(cases.id, row.id));
}

export async function retireFunctionWorkMemoryWithin(tx: Executor, companyId: string, functionId: string) {
  const rows = await tx
    .select()
    .from(cases)
    .where(and(eq(cases.companyId, companyId), eq(cases.businessFunctionId, functionId)))
    .for("update");
  for (const row of rows) await withdraw(tx, row);
}

async function briefAccount(tx: Executor, ctx: Context, approvalId: string): Promise<Account | undefined> {
  const [brief] = await tx
    .select({ rev: documentRevisions })
    .from(documents)
    .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
    .where(
      and(eq(documents.ownerKind, "work_product"), eq(documents.ownerId, ctx.work.id), eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY)),
    );
  if (!brief || !(await accountSource(tx, ctx, brief.rev.id))) return;
  const request = await commissioning(tx, ctx, ctx.type.workMemoryPolicy!.commitmentDecisionKey!);
  const payload = ApprovePayload.safeParse(request?.payload).data;
  if (!payload || !request || request.id !== approvalId || !brief.rev.authorId) return;
  // Every explicit reference on the approval must describe this version. A producer's label cannot override it.
  const subject = payload.subject?.kind === "document" ? payload.subject : null;
  if (
    (payload.revisionId && payload.revisionId !== brief.rev.id) ||
    (subject && ((subject.documentId && subject.documentId !== brief.rev.documentId) || subject.body !== brief.rev.body))
  )
    return;
  const exactApproved = !!payload.revisionId || !!subject;
  const leadBrief =
    brief.rev.revisionNumber === 1 &&
    brief.rev.summary?.trim().toLowerCase() === "brief" &&
    brief.rev.authorKind === "agent" &&
    brief.rev.authorId === (ctx.lead ?? ctx.team.leadAgentId);
  if (!exactApproved && !leadBrief) return;
  const lines = brief.rev.body
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!lines.length || !lines.slice(0, 3).every(safeExcerpt)) return;
  // A commissioned brief is the audience-facing deliverable. Never copy a request thread, task comment or attachment.
  return {
    ...empty,
    authorId: brief.rev.authorId,
    approvalId,
    sourceRevisionId: brief.rev.id,
    sourceDate: brief.rev.createdAt,
    sourceFingerprint: keyFor(ctx, "committed"),
    summary: {
      problem: lines[0]!.slice(0, 200),
      details: (lines[1] ?? lines[0]!).slice(0, 800),
      observedOutcome: (lines[2] ?? lines[0]!).slice(0, 800),
    },
  };
}

async function reconcile(tx: Executor, workId: string, submission?: { binding: Binding; input: SubmitWorkMemory }) {
  // Serialize mutations on the local work without holding this lock over a provider call.
  await tx.select({ id: workProducts.id }).from(workProducts).where(eq(workProducts.id, workId)).for("update");
  const ctx = await memoryContext(tx, workId);
  const rows = await tx.select().from(cases).where(eq(cases.workProductId, workId)).for("update");
  // An empty destination is a local outbox entry until the team bank can be provisioned.
  const target = ctx?.team.hindsightBankId ?? "";
  const policy = ctx?.type.workMemoryPolicy ?? disabledPolicy;
  const terminal = ctx && (await terminalAccount(tx, ctx));
  for (const row of rows) {
    if (!ctx || (!terminal && policy.mode === "disabled") || row.bankId !== target || row.teamId !== ctx.team.id) await withdraw(tx, row);
  }
  if (!ctx || (!terminal && policy.mode === "disabled") || (!target && !terminal)) {
    if (submission) throw new ConflictError("Configure this work type and its team bank before submitting a case.");
    return;
  }
  const current = rows.find((r) => r.bankId === target);
  const sameAudience =
    current?.teamId === ctx.team.id && current.businessFunctionId === ctx.work.businessFunctionId && current.typeId === ctx.type.id;
  const state = await disposition(tx, ctx);
  const prospective = policy.terminals.find((t) => t.stageId === ctx.work.stageId)?.outcome;
  const intended =
    ctx.work.closedAt || ctx.work.sentOutAt
      ? (state?.outcome ?? null)
      : (prospective ?? state?.outcome ?? (policy.commitmentDecisionKey ? "committed" : null));
  let account: Account =
    sameAudience && current
      ? {
          summary: current.summary,
          authorId: current.authorId,
          approvalId: current.approvalId,
          sourceRevisionId: current.sourceRevisionId,
          sourceFingerprint: current.sourceFingerprint,
          sourceDate: current.sourceDate,
          nominationReason: current.nominationReason,
        }
      : empty;
  if (sameAudience && current?.candidateAccount) {
    const pending = current.candidateAccount;
    account = { ...pending, sourceDate: pending.sourceDate ? new Date(pending.sourceDate) : null };
  }
  // A summary supplied while the final stage is being worked can turn live once, at its actual close.
  if (state?.verified && (ctx.work.closedAt || ctx.work.sentOutAt) && account.sourceFingerprint === keyFor(ctx, state.outcome, null))
    account = { ...account, sourceFingerprint: keyFor(ctx, state.outcome) };
  if (state?.approvalId && account.sourceFingerprint === keyFor(ctx, state.outcome) && !account.approvalId)
    account = { ...account, approvalId: state.approvalId };
  if (submission) {
    const { input, binding } = submission;
    if (binding.companyId !== ctx.work.companyId) throw new NotFoundError("Work product not found.");
    if (input.expectedRevision !== (current?.desiredRevision ?? 0))
      throw new ConflictError("The case changed. Read its current revision.", { revision: current?.desiredRevision ?? 0 });
    if (input.nominationReason && !binding.isLead) throw new ForbiddenError("The function lead nominates an exception.");
    if (policy.mode === "exceptions" && !(input.nominationReason || account.nominationReason))
      throw new ValidationError("A nominated exception needs a shareable reason.");
    if (input.approvalId && input.approvalId !== state?.approvalId)
      throw new ValidationError("The approval must establish this work product's commitment.");
    const source = await accountSource(tx, ctx, input.sourceRevisionId);
    const summary = { problem: input.problem, details: input.details, observedOutcome: input.observedOutcome };
    if (![...Object.values(summary), input.nominationReason ?? ""].every(safeExcerpt))
      throw new ValidationError("Use text excerpts without links. A verified public release supplies its own link.");
    if (
      !source ||
      ![...Object.values(summary), ...(input.nominationReason ? [input.nominationReason] : [])].every((text) =>
        source.rev.body.includes(text),
      )
    ) {
      throw new ValidationError(
        "Quote the current work-owned deliverable or team-case-summary revision. Restricted sources require a separate shareable summary.",
      );
    }
    account = {
      summary,
      authorId: binding.actorId,
      sourceDate: source.rev.createdAt,
      sourceRevisionId: source.rev.id,
      sourceFingerprint: keyFor(ctx, intended),
      approvalId: state?.approvalId ?? null,
      nominationReason: input.nominationReason ?? account.nominationReason,
    };
  } else if (
    state?.outcome === "committed" &&
    state.approvalId &&
    policy.mode === "all" &&
    !rows.some((row) => row.teamId !== ctx.team.id || row.bankId !== target || row.businessFunctionId !== ctx.work.businessFunctionId) &&
    (!account.summary || !(await validAccount(tx, ctx, account, "committed")))
  ) {
    const brief = await briefAccount(tx, ctx, state.approvalId);
    // A material change to the premise needs a new account. The unchanged old brief cannot describe the new premise.
    if (brief && brief.sourceRevisionId !== account.sourceRevisionId) account = brief;
  }
  if (!terminal && policy.mode === "exceptions" && !account.nominationReason) {
    if (current) await withdraw(tx, current);
    return;
  }
  if (!terminal && !submission && !state && !current) return;
  if (!terminal && !state && !submission && current && !current.sourceRevisionId && current.status !== "pending_evidence") return;
  const enriched =
    policy.mode !== "disabled" &&
    (policy.mode !== "exceptions" || !!account.nominationReason) &&
    !!state?.verified &&
    (!state.approvalId || account.approvalId === state.approvalId) &&
    (await validAccount(tx, ctx, account, state.outcome));
  const minimal = enriched && terminal?.sourceFingerprint !== "terminal-narrative" ? null : terminal;
  const live = enriched || !!minimal;
  const changes = {
    ...(minimal ?? account),
    candidateAccount:
      minimal &&
      account.sourceRevisionId &&
      (await accountSource(tx, ctx, account.sourceRevisionId)) &&
      account.sourceFingerprint === keyFor(ctx, intended)
        ? { ...account, sourceDate: account.sourceDate?.toISOString() ?? null }
        : null,
    lookbackRevisionId: terminal ? await findingRevision(tx, ctx) : null,
    teamId: ctx.team.id,
    typeKey: ctx.type.key,
    businessFunctionId: ctx.work.businessFunctionId,
    typeId: ctx.type.id,
    title: minimal ? minimal.summary.problem : enriched ? account.summary!.problem.slice(0, 200) : "",
    outcome: minimal?.outcome ?? state?.outcome ?? null,
    receiptRefs: minimal?.receiptRefs ?? (enriched && state ? [...state.receiptRefs, ...(terminal?.receiptRefs.filter(r => r.kind === "fact") ?? [])] : []),
    canonicalUrl: minimal?.canonicalUrl ?? (enriched ? (state?.url ?? null) : null),
    desiredOperation: live ? ("retain" as const) : ("remove" as const),
  };
  const status = live ? ("queued" as const) : ("pending_evidence" as const);
  if (
    current &&
    Object.entries(changes).every(([key, value]) => isDeepStrictEqual(current[key as keyof MemoryRow], value)) &&
    (live || current.status === "pending_evidence")
  )
    return { revision: current.desiredRevision, status: current.status };
  const next = {
    ...changes,
    status,
    desiredRevision: (current?.desiredRevision ?? 0) + 1,
    nextDeliveryAt: new Date(),
    lastDeliveryError: null,
  };
  if (current) await tx.update(cases).set(next).where(eq(cases.id, current.id));
  else
    await tx.insert(cases).values({
      ...next,
      id: newId(),
      companyId: ctx.work.companyId,
      workProductId: workId,
      bankId: target,
      acknowledgedRevision: live ? 0 : next.desiredRevision,
    });
  return { revision: next.desiredRevision, status };
}

export async function refreshWorkMemoryWithin(tx: Executor, workId: string) {
  await reconcile(tx, workId);
}

export async function submitWorkMemoryWithin(tx: Executor, binding: Binding, body: SubmitWorkMemory) {
  const result = await reconcile(tx, binding.workProductId, { binding, input: SubmitWorkMemory.parse(body) });
  if (!result) throw new ConflictError("The case could not be submitted.");
  return result;
}

export async function refreshApprovalWorkMemoryWithin(tx: Executor, companyId: string, taskId: string) {
  const rows = await tx
    .select({ id: workProducts.id })
    .from(workProducts)
    .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
    .where(
      and(
        eq(workProducts.companyId, companyId),
        sql`${deliverableTypes.workMemoryPolicy}->>'commitmentDecisionKey' is not null`,
        or(
          eq(workProducts.createdByTaskId, taskId),
          inArray(workProducts.id, tx.select({ id: tasks.workProductId }).from(tasks).where(eq(tasks.id, taskId))),
        ),
      ),
    );
  for (const { id } of rows) await refreshWorkMemoryWithin(tx, id);
}
