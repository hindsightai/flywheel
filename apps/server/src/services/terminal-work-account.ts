import { documentRevisions, documents, facts, measures, teams, workProductActivity, allWorkProductLookbacks as workProductLookbacks, workProductMemoryCases as cases, type Executor } from "@hindsight-os/db";
import { TerminalWorkAccount, WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsight-os/shared";
import { getViewSelectedFields, and, desc, eq, isNull, sql } from "drizzle-orm";
import { lookbackEvidence } from "./lookback-evidence";
import { accountSource, currentDocument, publicAuthoringTask, type memoryContext } from "./work-product-memory-evidence";

type Context = NonNullable<Awaited<ReturnType<typeof memoryContext>>>;

export async function currentAccount(tx: Executor, companyId: string, workId: string, teamId: string) {
  const [row] = await tx.select({ revision: cases.desiredRevision, summary: cases.summary }).from(cases)
    .innerJoin(teams, and(eq(teams.id, cases.teamId), eq(cases.bankId, sql<string>`coalesce(${teams.hindsightBankId}, '')`)))
    .where(and(eq(cases.companyId, companyId), eq(cases.workProductId, workId), eq(cases.teamId, teamId), eq(cases.desiredOperation, "retain")))
    .orderBy(desc(cases.desiredRevision)).limit(1);
  return { revision: row?.revision ?? 0, summary: row?.summary ?? null };
}

export const safeAccountText = (text: string) => !/(?:[a-z][a-z\d+.-]*:\/\/|\bmailto:|\bwww\.|\]\(\s*(?:\/|#))/i.test(text);

/** Team-visible source links only. Reading material in a review does not authorize exporting it. */
export async function accountCitations(tx: Executor, ctx: Context, refs: string[], links: Record<string, string>) {
  const result: Record<string, string> = {};
  for (const ref of new Set(refs)) {
    if (!Object.hasOwn(links, ref)) continue;
    const [kind, id] = ref.split(":");
    if (!id) continue;
    if (kind === "revision") {
      if (!await accountSource(tx, ctx, id)) continue;
    } else if (kind === "work_product") {
      if (id !== ctx.work.id || !await publicAuthoringTask(tx, ctx, ctx.work.createdByTaskId, null)) continue;
    } else if (!["task", "decision", "interaction", "comment"].includes(kind!)) continue;
    result[ref] = links[ref]!;
  }
  return result;
}

export async function shareableStopReason(tx: Executor, ctx: Context) {
  if (!ctx.work.stopReason || !safeAccountText(ctx.work.stopReason)) return null;
  const [event] = await tx.select({task: workProductActivity.taskId}).from(workProductActivity)
    .where(and(eq(workProductActivity.workProductId, ctx.work.id), eq(workProductActivity.companyId, ctx.work.companyId),
      eq(workProductActivity.kind, "closed"), eq(workProductActivity.note, ctx.work.stopReason))).limit(1);
  return event?.task && await publicAuthoringTask(tx, ctx, event.task, null) ? ctx.work.stopReason.slice(0, 800) : null;
}

const sourceLabels: Record<string, string> = {
  work_product: "Work product", revision: "Source revision", task: "Task",
  decision: "Decision", interaction: "Review", comment: "Feedback",
};

export async function terminalDescription(tx: Executor, ctx: Context) {
  const policy = ctx.type.workMemoryPolicy;
  if (policy && policy.mode !== "all") return null;
  const [saved] = await tx.select({ receipt: getViewSelectedFields(workProductLookbacks), doc: documents, rev: documentRevisions })
    .from(workProductLookbacks)
    .innerJoin(documentRevisions, eq(documentRevisions.id, workProductLookbacks.accountRevisionId))
    .innerJoin(documents, eq(documents.currentRevisionId, documentRevisions.id))
    .where(and(eq(workProductLookbacks.workProductId, ctx.work.id), eq(workProductLookbacks.teamId, ctx.team.id),
      eq(workProductLookbacks.companyId, ctx.work.companyId), eq(workProductLookbacks.businessFunctionId, ctx.work.businessFunctionId),
      isNull(workProductLookbacks.retiredReason), eq(documents.ownerKind, "work_product"), eq(documents.ownerId, ctx.work.id),
      eq(documents.key, "terminal-work-account"), isNull(documents.sourceTrust)));
  if (saved) {
    const account = TerminalWorkAccount.parse(JSON.parse(saved.rev.body));
    const evidence = await lookbackEvidence(tx, saved.receipt);
    const links = await accountCitations(tx, ctx, account.passages.flatMap(p => p.sourceRefs), evidence.sourceLinks);
    if (account.passages.every(p => safeAccountText(p.text) && p.sourceRefs.every(ref => Object.hasOwn(links, ref)))) {
      return { authored: true, revision: saved.rev, details: account.passages.map(p => p.text + "\n" + p.sourceRefs.map(ref => "[" + sourceLabels[ref.split(":")[0]!] + "](" + links[ref] + ")").join(" · ")).join("\n\n") };
    }
  }
  const shareable = await currentDocument(tx, ctx, "team-case-summary");
  const id = shareable?.rev.id ?? ctx.work.approvedRevisionId;
  const source = id && await accountSource(tx, ctx, id);
  if (!source || (source.doc.key === WORK_PRODUCT_DELIVERABLE_KEY && source.rev.id !== ctx.work.approvedRevisionId)) return null;
  const paragraphs = source.rev.body.replace(/^---\r?\n[\s\S]*?\n---\r?\n/, "").split(/\n\s*\n/)
    .map(p => p.trim()).filter(p => p && !/^[#`<|]/.test(p) && safeAccountText(p)).slice(0, 2);
  const change = source.rev.summary?.trim();
  if (change && change.split(/\s+/).length >= 5 && safeAccountText(change) && !paragraphs.includes(change)) {
    paragraphs.unshift(change.slice(0, 400));
  }
  const prose = paragraphs.join("\n\n").slice(0, 1600);
  return prose ? { authored: false, revision: source.rev, details: prose } : null;
}

export async function terminalReadings(tx: Executor, ctx: Context) {
  if (ctx.type.workMemoryPolicy && ctx.type.workMemoryPolicy.mode !== "all") return [];
  const rows = await tx.selectDistinctOn([facts.measureId], { id: facts.id, name: measures.name, unit: measures.unit, at: facts.readAt, effective: facts.effectiveDate,
    value: facts.value, currency: facts.currency, task: facts.taskId }).from(facts).innerJoin(measures, eq(measures.id, facts.measureId))
    .where(and(eq(facts.companyId, ctx.work.companyId), eq(facts.businessFunctionId, ctx.work.businessFunctionId), eq(facts.workProductId, ctx.work.id)))
    .orderBy(facts.measureId, desc(sql`coalesce(${facts.effectiveDate}, (${facts.readAt} at time zone 'UTC')::date)`), desc(facts.readAt), desc(facts.revision), desc(facts.id)).limit(8);
  const permitted = [];
  for (const row of rows) {
    if (!await publicAuthoringTask(tx, ctx, row.task, null)) continue;
    const observedAt = row.at.toISOString();
    const value = row.unit === "money_cents" && row.currency
      ? (Number(row.value) / 100).toFixed(2) + " " + row.currency
      : Number(row.value) + " " + row.unit;
    permitted.push({
      id: row.id, at: observedAt,
      text: `${row.name}: ${value} (${row.effective ?? observedAt.slice(0, 10)})`,
    });
  }
  return permitted;
}
