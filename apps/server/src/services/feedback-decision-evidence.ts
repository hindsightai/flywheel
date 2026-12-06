import { and, eq, inArray, isNull, or } from "drizzle-orm";
import {
  documentRevisions,
  documents,
  businessFunctions,
  routineRevisions,
  routines,
  rules,
  runs,
  skills,
  skillVersions,
  skillFiles,
  taskInteractions,
  type Executor,
} from "@hindsight-os/db";
import { ApprovePayload, Id, type FeedbackDecisionReport, type RecordFeedbackDecision } from "@hindsight-os/shared";
import { ValidationError } from "../errors";
import { TOOL_SET_TO_ALLOW, TOOL_SET_TO_ALLOW_EARLIER } from "./rules";
import { allowedDocument, type Binding } from "./feedback-decision-scope";
type Entry = FeedbackDecisionReport["entries"][number];
export const invalid = () => new ValidationError("Cite the saved change from this feedback assignment.");

function verifiedWording(change: RecordFeedbackDecision["changes"][number], before: string, after: string) {
  const was = before.includes(change.change),
    now = after.includes(change.change);
  return change.operation === "remove" ? was && !now : now && !was;
}

export function routineVersion(tx: Executor, b: Binding, id: string) {
  return tx
    .select({ v: routineRevisions, name: routines.name })
    .from(routineRevisions)
    .innerJoin(routines, eq(routines.id, routineRevisions.routineId))
    .where(
      and(
        eq(routineRevisions.companyId, b.companyId),
        eq(routineRevisions.taskId, b.taskId),
        eq(routines.businessFunctionId, b.functionId),
        eq(routineRevisions.id, id),
      ),
    );
}
export async function appliedEffect(
  tx: Executor,
  b: Binding,
  change: RecordFeedbackDecision["changes"][number],
  at: Date,
): Promise<Pick<Entry, "status" | "appliedBy" | "evidence">> {
  const ref = change.effect;
  if (ref.kind === "routine_revision") {
    const [row] = await routineVersion(tx, b, ref.id);
    if (!row || row.v.createdAt < at) throw invalid();
    const [previous] = await tx
      .select({ definition: routineRevisions.definition })
      .from(routineRevisions)
      .where(and(eq(routineRevisions.routineId, row.v.routineId), eq(routineRevisions.revisionNumber, row.v.revisionNumber - 1)));
    if (!verifiedWording(change, JSON.stringify(previous?.definition ?? {}), JSON.stringify(row.v.definition))) throw invalid();
    return { status: "applied", appliedBy: row.v.authorId, evidence: "routine_revision:" + ref.id };
  }
  if (ref.kind === "held_skill") {
    const [ask] = await tx
      .select()
      .from(taskInteractions)
      .where(and(eq(taskInteractions.id, ref.id), eq(taskInteractions.companyId, b.companyId)));
    const held = ApprovePayload.safeParse(ask?.payload).data?.effect;
    if (
      !ask ||
      ask.createdAt < at ||
      held?.kind !== "write_skill" ||
      held.taskId !== b.taskId ||
      held.teamId !== b.teamId ||
      (change.operation === "remove"
        ? held.files.some((f) => f.body.includes(change.change))
        : !held.files.some((f) => f.body.includes(change.change)))
    )
      throw invalid();
    const version = Id.safeParse(ask.result?.skillVersionId);
    if (ask.result?.effectState === "done" && version.success)
      return appliedEffect(tx, b, { ...change, effect: { kind: "skill_version", id: version.data } }, at);
    const waiting = ask.status === "pending" || ask.status === "change_requested";
    return { status: waiting ? ("pending" as const) : ("refused" as const), appliedBy: null, evidence: "interaction:" + ref.id };
  }
  if (ref.kind === "rule") {
    const [rule] = await tx
      .select()
      .from(rules)
      .where(
        and(
          eq(rules.companyId, b.companyId),
          eq(rules.id, ref.id),
          eq(rules.businessFunctionId, b.functionId),
          eq(rules.proposedOnTaskId, b.taskId),
        ),
      );
    if (!rule || rule.createdAt < at || rule.text !== change.change || change.operation === "remove") throw invalid();
    const [next] = await tx
      .select()
      .from(rules)
      .where(and(eq(rules.companyId, b.companyId), eq(rules.replacesRuleId, rule.id)));
    const applied =
      next &&
      next.text === change.change &&
      (next.status === "active" ||
        (next.status === "dropped" && !!next.reason && [TOOL_SET_TO_ALLOW, TOOL_SET_TO_ALLOW_EARLIER].includes(next.reason)));
    return {
      status: applied ? ("applied" as const) : next ? ("refused" as const) : ("pending" as const),
      appliedBy: applied ? next.createdById : null,
      evidence: "rule:" + (next?.id ?? rule.id),
    };
  }
  if (ref.kind === "skill_version") {
    const [row] = await tx
      .select({ v: skillVersions })
      .from(skillVersions)
      .innerJoin(skills, eq(skills.id, skillVersions.skillId))
      .where(
        and(
          eq(skillVersions.id, ref.id),
          eq(skillVersions.companyId, b.companyId),
          eq(skillVersions.taskId, b.taskId),
          eq(skills.teamId, b.teamId),
        ),
      );
    if (!row || row.v.createdAt < at) throw invalid();
    const files = await tx
      .select({ body: skillFiles.body, path: skillFiles.path })
      .from(skillFiles)
      .where(eq(skillFiles.versionId, ref.id));
    const oldFiles = await tx
      .select({ body: skillFiles.body, path: skillFiles.path })
      .from(skillFiles)
      .innerJoin(skillVersions, eq(skillVersions.id, skillFiles.versionId))
      .where(and(eq(skillVersions.skillId, row.v.skillId), eq(skillVersions.versionNumber, row.v.versionNumber - 1)));
    const paths = new Set([...files, ...oldFiles].map((f) => f.path));
    if (
      !Array.from(paths).some((path) =>
        verifiedWording(change, oldFiles.find((f) => f.path === path)?.body ?? "", files.find((f) => f.path === path)?.body ?? ""),
      )
    )
      throw invalid();
    return { status: "applied" as const, appliedBy: row.v.authorId, evidence: "skill_version:" + ref.id };
  }
  const [row] = await tx
    .select({ v: documentRevisions, doc: documents })
    .from(documentRevisions)
    .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
    .where(
      and(
        eq(documentRevisions.companyId, b.companyId),
        eq(documentRevisions.id, ref.id),
        or(
          eq(documentRevisions.taskId, b.taskId),
          inArray(documentRevisions.runId, tx.select({ id: runs.id }).from(runs).where(eq(runs.taskId, b.taskId))),
        ),
        isNull(documents.sourceTrust),
      ),
    );
  if (change.scope === "ongoing" && row?.doc.ownerKind === "work_product")
    throw new ValidationError("A work product revision is a local change. Cite an adopted instruction for future work.");
  if (!row || row.v.createdAt < at || !(await allowedDocument(tx, b, row.doc))) throw invalid();
  const [previous] = await tx
    .select({ body: documentRevisions.body })
    .from(documentRevisions)
    .where(and(eq(documentRevisions.documentId, row.v.documentId), eq(documentRevisions.revisionNumber, row.v.revisionNumber - 1)));
  if (!verifiedWording(change, previous?.body ?? "", row.v.body)) throw invalid();
  return { status: "applied" as const, appliedBy: row.v.authorId, evidence: "revision:" + ref.id };
}

/** Recheck evidence ownership before returning a locally saved excerpt or sending it to the team. */
export async function visibleReport(tx: Executor, b: Binding, report: FeedbackDecisionReport) {
  const [fn] = await tx
    .select({ id: businessFunctions.id })
    .from(businessFunctions)
    .where(
      and(eq(businessFunctions.id, b.functionId), eq(businessFunctions.teamId, b.teamId), eq(businessFunctions.companyId, b.companyId)),
    );
  if (!fn) return false;
  for (const e of report.entries) {
    const [kind, id] = e.evidence.split(":");
    if (!id) return false;
    switch (kind) {
      case "routine_revision":
        if (!(await routineVersion(tx, b, id))[0]) return false;
        break;
      case "revision": {
        const [row] = await tx
          .select({ doc: documents })
          .from(documentRevisions)
          .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
          .where(and(eq(documentRevisions.id, id), eq(documentRevisions.companyId, b.companyId)));
        if (!row || !(await allowedDocument(tx, b, row.doc))) return false;
        break;
      }
      case "skill_version": {
        const [row] = await tx
          .select({ id: skills.id })
          .from(skills)
          .innerJoin(skillVersions, eq(skills.id, skillVersions.skillId))
          .where(and(eq(skillVersions.id, id), eq(skills.teamId, b.teamId), eq(skills.companyId, b.companyId)));
        if (!row) return false;
        break;
      }
      case "rule": {
        const [row] = await tx
          .select({ id: rules.id })
          .from(rules)
          .where(and(eq(rules.id, id), eq(rules.businessFunctionId, b.functionId), eq(rules.companyId, b.companyId)));
        if (!row) return false;
        break;
      }
      case "interaction": {
        const [ask] = await tx
          .select({ payload: taskInteractions.payload })
          .from(taskInteractions)
          .where(and(eq(taskInteractions.id, id), eq(taskInteractions.companyId, b.companyId)));
        const held = ApprovePayload.safeParse(ask?.payload).data?.effect;
        if (held?.kind !== "write_skill" || held.teamId !== b.teamId || held.taskId !== b.taskId) return false;
        break;
      }
      default:
        return false;
    }
  }
  return true;
}
