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
import { fileEdits, routineEdits, textEdits, type Effect, type Edit, type FileBody } from "./feedback-citations";

type Scope = Pick<Binding, "companyId" | "teamId" | "functionId" | "taskId">;
type Change = RecordFeedbackDecision["changes"][number];
type Entry = FeedbackDecisionReport["entries"][number];

function verifiedWording(change: RecordFeedbackDecision["changes"][number], before: string, after: string) {
  const was = before.includes(change.change),
    now = after.includes(change.change);
  return change.operation === "remove" ? was && !now : now && !was;
}

export function routineVersion(tx: Executor, b: Scope, id: string) {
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
type Receipt = Pick<Entry, "status" | "appliedBy" | "evidence">;
interface Evidence {
  edits: Edit[];
  receipt: Receipt;
  legacy: (change: Change) => boolean;
  unprovenRemoval?: (change: Change) => boolean;
  localOnly?: boolean;
  appliedCitations?: Map<string, Edit["citation"]>;
}
const unavailable = () => new ValidationError("This saved change is unavailable for this feedback assignment.");

function fileEvidence(ref: Effect, previous: FileBody[], current: FileBody[], receipt: Receipt): Evidence {
  const before = new Map(previous.map((f) => [f.path, f.body]));
  const after = new Map(current.map((f) => [f.path, f.body]));
  const paths = [...new Set([...before.keys(), ...after.keys()])];
  return {
    edits: fileEdits(ref, previous, current),
    receipt,
    legacy: (change) => paths.some((path) => verifiedWording(change, before.get(path) ?? "", after.get(path) ?? "")),
  };
}

function versionFiles(tx: Executor, companyId: string, versionId: string) {
  return tx
    .select({ path: skillFiles.path, body: skillFiles.body })
    .from(skillFiles)
    .where(and(eq(skillFiles.companyId, companyId), eq(skillFiles.versionId, versionId)));
}

async function skillEvidence(tx: Executor, b: Scope, ref: Effect, at: Date, expected?: { slug: string; agentId: string }) {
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
        eq(skills.companyId, b.companyId),
        expected ? eq(skills.slug, expected.slug) : undefined,
      ),
    );
  if (!row || row.v.createdAt < at || (expected && (row.v.authorId !== expected.agentId || row.v.authorKind !== "agent")))
    throw unavailable();
  const [previous] = await tx
    .select({ id: skillVersions.id })
    .from(skillVersions)
    .where(
      and(
        eq(skillVersions.companyId, b.companyId),
        eq(skillVersions.skillId, row.v.skillId),
        eq(skillVersions.versionNumber, row.v.versionNumber - 1),
      ),
    );
  if (!previous && row.v.versionNumber !== 1) throw unavailable();
  return fileEvidence(ref, previous ? await versionFiles(tx, b.companyId, previous.id) : [], await versionFiles(tx, b.companyId, ref.id), {
    status: "applied",
    appliedBy: row.v.authorId,
    evidence: "skill_version:" + ref.id,
  });
}

/** Resolve the scope before constructing any edit. Both public operations use this read. */
async function evidenceFor(tx: Executor, b: Scope, ref: Effect, at: Date): Promise<Evidence> {
  if (ref.kind === "skill_version") return skillEvidence(tx, b, ref, at);
  if (ref.kind === "routine_revision") {
    const [row] = await routineVersion(tx, b, ref.id);
    if (!row || row.v.createdAt < at) throw unavailable();
    const [previous] = await tx
      .select({ definition: routineRevisions.definition })
      .from(routineRevisions)
      .where(and(eq(routineRevisions.routineId, row.v.routineId), eq(routineRevisions.revisionNumber, row.v.revisionNumber - 1)));
    if (!previous && row.v.revisionNumber !== 1) throw unavailable();
    const { scheduleChange: _oldReceipt, ...before } = previous?.definition ?? {};
    const { scheduleChange: _receipt, ...after } = row.v.definition;
    return {
      edits: routineEdits(ref, before, row.v.definition),
      receipt: { status: "applied", appliedBy: row.v.authorId, evidence: "routine_revision:" + ref.id },
      legacy: (change) =>
        verifiedWording(change, JSON.stringify(before), JSON.stringify(after)) ||
        verifiedWording(
          change,
          typeof before.instructions === "string" ? before.instructions : "",
          typeof after.instructions === "string" ? after.instructions : "",
        ),
    };
  }
  if (ref.kind === "held_skill") {
    const [ask] = await tx
      .select()
      .from(taskInteractions)
      .where(and(eq(taskInteractions.id, ref.id), eq(taskInteractions.companyId, b.companyId), eq(taskInteractions.kind, "approve")));
    const held = ApprovePayload.safeParse(ask?.payload).data?.effect;
    if (!ask || held?.kind !== "write_skill" || (held.proposedAt ? new Date(held.proposedAt) : ask.createdAt) < at || held.taskId !== b.taskId || held.teamId !== b.teamId)
      throw unavailable();
    let oldFiles: FileBody[] = [];
    if (held.baselineVersionId) {
      const [baseline] = await tx
        .select({ id: skillVersions.id })
        .from(skillVersions)
        .innerJoin(skills, eq(skills.id, skillVersions.skillId))
        .where(
          and(
            eq(skillVersions.id, held.baselineVersionId),
            eq(skillVersions.companyId, b.companyId),
            eq(skills.companyId, b.companyId),
            eq(skills.slug, held.slug),
            or(eq(skills.teamId, b.teamId), isNull(skills.teamId)),
          ),
        );
      if (!baseline) throw unavailable();
      oldFiles = await versionFiles(tx, b.companyId, baseline.id);
    }
    const waiting = ask.status === "pending" || ask.status === "change_requested";
    const proposal = fileEvidence(ref, oldFiles, held.files, {
      status: waiting ? "pending" : "refused",
      appliedBy: null,
      evidence: "interaction:" + ref.id,
    });
    // Older proposals did not save a baseline. Only a pending entry already in the report can
    // keep waiting on a removal that still lacks proof. Approval supplies the actual predecessor.
    if (held.baselineVersionId === undefined) {
      proposal.edits = [];
      proposal.unprovenRemoval = (change) => change.operation === "remove" && !held.files.some((file) => file.body.includes(change.change));
    }
    if (ask.status !== "accepted" || ask.result?.effectState !== "done") return proposal;
    const version = Id.safeParse(ask.result.skillVersionId);
    if (!version.success) throw unavailable();
    const applied = await skillEvidence(tx, b, { kind: "skill_version", id: version.data }, at, held);
    const appliedCitations = new Map(applied.edits.map((edit) => [edit.identity, edit.citation]));
    return {
      receipt: applied.receipt,
      edits: proposal.edits.filter((edit) => appliedCitations.has(edit.identity)),
      appliedCitations,
      // For a legacy proposal the wording must be absent in its files, and the applied edit
      // must positively establish that the wording existed before approval and was removed.
      legacy: (change) => (proposal.legacy(change) || proposal.unprovenRemoval?.(change) === true) && applied.legacy(change),
    };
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
          eq(rules.source, "proposed"),
        ),
      );
    if (!rule || rule.createdAt < at) throw unavailable();
    const [next] = await tx
      .select()
      .from(rules)
      .where(and(eq(rules.companyId, b.companyId), eq(rules.replacesRuleId, rule.id)));
    const applied =
      next &&
      next.text === rule.text &&
      (next.status === "active" ||
        (next.status === "dropped" && !!next.reason && [TOOL_SET_TO_ALLOW, TOOL_SET_TO_ALLOW_EARLIER].includes(next.reason)));
    return {
      edits: textEdits(ref, "text", null, rule.text),
      receipt: {
        status: applied ? "applied" : next ? "refused" : "pending",
        appliedBy: applied ? next.createdById : null,
        evidence: "rule:" + (next?.id ?? rule.id),
      },
      legacy: (change) => change.operation !== "remove" && change.change === rule.text,
    };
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
          inArray(
            documentRevisions.runId,
            tx
              .select({ id: runs.id })
              .from(runs)
              .where(and(eq(runs.taskId, b.taskId), eq(runs.companyId, b.companyId))),
          ),
        ),
        isNull(documents.sourceTrust),
      ),
    );
  if (!row || row.v.createdAt < at || !(await allowedDocument(tx, b, row.doc))) throw unavailable();
  const [previous] = await tx
    .select({ body: documentRevisions.body })
    .from(documentRevisions)
    .where(and(eq(documentRevisions.documentId, row.v.documentId), eq(documentRevisions.revisionNumber, row.v.revisionNumber - 1)));
  if (!previous && row.v.revisionNumber !== 1) throw unavailable();
  return {
    localOnly: row.doc.ownerKind === "work_product",
    edits: textEdits(ref, "body", previous?.body ?? null, row.v.body),
    receipt: { status: "applied", appliedBy: row.v.authorId, evidence: "revision:" + ref.id },
    legacy: (change) => verifiedWording(change, previous?.body ?? "", row.v.body),
  };
}

export async function listCitations(tx: Executor, b: Scope, effect: Effect, at: Date, cursor?: string) {
  const { edits } = await evidenceFor(tx, b, effect, at);
  const offset = cursor === undefined ? 0 : edits.findIndex((edit) => edit.citation.id === cursor) + 1;
  if (cursor !== undefined && offset === 0)
    throw new ValidationError("Read the available edits again to get a current continuation cursor.");
  const citations = edits.slice(offset, offset + 10).map((edit) => edit.citation);
  return { citations, nextCursor: offset + citations.length < edits.length ? citations.at(-1)!.id : null };
}

export async function appliedEffect(
  tx: Executor,
  b: Scope,
  change: Change,
  at: Date,
  previouslyRecorded = false,
): Promise<Receipt & Pick<Entry, "verifiedCitation">> {
  const evidence = await evidenceFor(tx, b, change.effect, at);
  if (change.scope === "ongoing" && evidence.localOnly)
    throw new ValidationError("A work product revision is a local change. Cite an adopted instruction for future work.");
  if (change.effect.citationId) {
    const selected = evidence.edits.find((edit) => edit.citation.id === change.effect.citationId);
    if (!selected) throw new ValidationError("Read the available edits for this effect and select a current citation.");
    if (change.operation && change.operation !== selected.citation.operation)
      throw new ValidationError("Use the operation shown on the selected citation.");
    return { ...evidence.receipt, verifiedCitation: evidence.appliedCitations?.get(selected.identity) ?? selected.citation };
  }
  const keptRemoval = previouslyRecorded && evidence.unprovenRemoval?.(change);
  if (change.operation === "replace" || (!evidence.legacy(change) && !keptRemoval))
    throw new ValidationError("The quoted passage does not verify this edit. Read the available edits and select a citation.");
  return evidence.receipt;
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
