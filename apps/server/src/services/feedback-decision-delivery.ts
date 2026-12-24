import { appliedEffect } from "./feedback-decision-evidence";
import { and, eq, getTableColumns, gt, isNull, lte, sql } from "drizzle-orm";
import { feedbackDecisions as bindings, type Database } from "@hindsightai/db";
import type { FeedbackDecisionReport } from "@hindsightai/shared";
import { findCompanyById } from "../repos/companies";
import type { Logger } from "../log";
import { appendReport, currentGuidance, feedbackTags, latestReport } from "./feedback-decisions";
import { ValidationError } from "../errors";
import type { PersonNotes } from "./person-notes";
import type { TeamBanks } from "./team-banks";

function content(report: FeedbackDecisionReport) {
  return [
    "Feedback from " + report.speaker + " (" + report.at + ")",
    "Original: " + report.sourceId,
    ...report.entries.map((e) =>
      [
        "## " + (e.operation === "remove" ? "Removed: " : "") + e.change,
        e.scope + " · " + e.status,
        "Decided by " + e.decidedBy + " (" + e.decidingId + ")",
        "Reason: " + e.reason,
        "Applied by: " + (e.appliedBy ?? e.status),
        "Change entry: " + e.entryId,
        "Evidence: " + e.evidence,
        ...(e.verifiedCitation ? ["Verified edit: " + e.verifiedCitation.path + " (" + e.verifiedCitation.operation + "), citation " + e.verifiedCitation.id] : []),
        ...(e.supersedes ? ["Supersedes " + e.supersedes.decisionId + " entry " + e.supersedes.entryId] : []),
      ].join("\n"),
    ),
  ].join("\n\n");
}
/** Operator repair. Never replay the message, edit or approval. Dry run by default. */
export async function repairFeedbackDelivery(db: Database, notes: PersonNotes,
  scope: { companyId: string; teamId: string; functionId: string }, apply = false) {
  const gap = and(eq(bindings.companyId, scope.companyId), eq(bindings.teamId, scope.teamId),
    eq(bindings.functionId, scope.functionId), gt(bindings.revision, bindings.delivered), isNull(bindings.nextDelivery));
  const ids: string[] = [];
  for (const b of await db.select().from(bindings).where(gap)) {
    const report = await latestReport(db, b);
    if (!report || !await currentGuidance(db, notes, b, report)) continue;
    if (apply) {
      const updated = await db.update(bindings).set({ nextDelivery: new Date() })
        .where(and(gap, eq(bindings.id, b.id), eq(bindings.revision, b.revision))).returning({ id: bindings.id });
      if (!updated.length) continue;
    }
    ids.push(b.id);
  }
  return ids;
}

export function createFeedbackDelivery(db: Database, notes: PersonNotes, banks: TeamBanks, log: Logger) {
  const shutdown = new AbortController();
  let background: Promise<void> | undefined;
  async function deliverPending(now = new Date()) {
    const due = await db
      .select({ id: bindings.id })
      .from(bindings)
      .where(lte(bindings.nextDelivery, now))
      .orderBy(bindings.nextDelivery, bindings.id)
      .limit(10);
    let count = 0;
    for (const { id } of due) {
      if (shutdown.signal.aborted) break;
      count += await db
        .transaction(async (tx) => {
          // Serialize remote writes across workers without holding the capture row during I/O.
          const lock = await tx.execute<{ locked: boolean }>(
            sql`select pg_try_advisory_xact_lock(hashtextextended(${"feedback-delivery:" + id},0)) as locked`,
          );
          if (!lock[0]?.locked) return 0;
          // A reversal can invalidate delivery without changing the original audit revision.
          const columns = { ...getTableColumns(bindings), version: sql<string>`xmin::text` };
          const [b] = await tx
            .select(columns)
            .from(bindings)
            .where(and(eq(bindings.id, id), lte(bindings.nextDelivery, now)));
          if (!b) return 0;
          const original = await latestReport(tx, b);
          if (!original) return 0;
          let changed = false;
          for (const entry of original.entries.filter((e) => e.status === "pending")) {
            try {
              const verified = await appliedEffect(tx, b, entry, new Date(original.at), true);
              if (verified.status !== "pending") {
                Object.assign(entry, verified);
                changed = true;
              }
            } catch (error) {
              if (!(error instanceof ValidationError)) throw error;
              // A withdrawn or replaced proposal no longer verifies this particular edit.
              entry.status = "unapplied";
              changed = true;
            }
          }
          if (changed) {
            // Commit the local settlement before calling the bank. Capture never waits on remote I/O.
            const settled = await db.transaction(async (writer) => {
              const [current] = await writer.select().from(bindings).where(eq(bindings.id, id)).for("update");
              if (current?.revision !== b.revision) return null;
              await appendReport(writer, current, original);
              return (await writer.select(columns).from(bindings).where(eq(bindings.id, id)))[0]!;
            });
            if (settled === null) return 0;
            Object.assign(b, settled);
          }
          const stillPending = original.entries.some((e) => e.status === "pending");
          const key = and(eq(bindings.id, b.id), eq(bindings.revision, b.revision), sql`xmin::text = ${b.version}`);
          const later = new Date(now.getTime() + 60_000);
          try {
            const report = await currentGuidance(tx, notes, b, original);
            const nextDelivery = stillPending ? later : null;
            if (report && b.delivered === b.revision) {
              await tx.update(bindings).set({ nextDelivery }).where(key);
              return 0;
            }
            // Pending-only proposals have never been indexed. An applied entry might have
            // reached the bank even if the acknowledgement was lost.
            const withdraw = b.delivered > 0 || original.entries.some(e => e.scope === "ongoing" && e.status === "applied");
            if (!report && !withdraw) {
              await tx.update(bindings).set({ nextDelivery }).where(key);
              return 0;
            }
            const company = await findCompanyById(tx, b.companyId);
            const target = company && (report ? await banks.ofTeamId(company, b.teamId) : await banks.existing(company, b.teamId));
            if (!report) {
              if (target) await target.hindsight.removeDocument({ bankId: target.bankId, documentId: "feedback_decision:" + id }, shutdown.signal);
              log.info("Feedback excluded from team memory", { decisionId: id, reason: "no_current_visible_guidance" });
              await tx.update(bindings).set({ delivered: 0, nextDelivery }).where(key);
              return 0;
            }
            if (!target) throw new Error("Team bank unavailable");
            await target.hindsight.retainDocument(
              {
                bankId: target.bankId,
                documentId: "feedback_decision:" + id,
                content: content(report),
                timestamp: report.decidedAt ?? report.at,
                tags: feedbackTags(
                  b.teamId,
                  b.functionId,
                  report.entries.flatMap((e) => e.stageIds),
                ),
                metadata: {
                  decision_id: id,
                  source_id: b.sourceId,
                  decision_time: report.decidedAt ?? report.at,
                  feedback_time: report.at,
                  local_revision: String(b.revision),
                  source_refs: JSON.stringify(report.entries.map((e) => e.evidence)),
                  source_links: JSON.stringify(
                    report.entries.map((e) => `/api/v1/agents/me/feedback-decisions/${id}/${b.revision}?entryId=${e.entryId}`),
                  ),
                  ...(report.taskId ? { task_id: report.taskId } : {}),
                  ...(report.workProductId ? { work_product_id: report.workProductId } : {}),
                  ...(report.threadId ? { review_thread_id: report.threadId } : {}),
                  ...(report.reviewedRevisionId ? { reviewed_revision_id: report.reviewedRevisionId } : {}),
                  report_url: `/api/v1/agents/me/feedback-decisions/${id}/${b.revision}`,
                },
              },
              shutdown.signal,
            );
          } catch (error) {
            log.warn("Feedback decision delivery will retry", { decisionId: id, error: String(error) });
            await tx.update(bindings).set({ nextDelivery: later }).where(key);
            return 0;
          }
          await tx.update(bindings).set({ delivered: b.revision, nextDelivery: stillPending ? later : null }).where(key);
          return 1;
        })
        .catch(async (error) => {
          log.warn("Could not reconcile this feedback decision", { decisionId: id, error: String(error) });
          await db
            .update(bindings)
            .set({ nextDelivery: new Date(now.getTime() + 60_000) })
            .where(and(eq(bindings.id, id), lte(bindings.nextDelivery, now)));
          return 0;
        });
    }
    return count;
  }
  function startDelivery(now: Date) {
    if (!background && !shutdown.signal.aborted)
      background = deliverPending(now)
        .then(() => undefined)
        .catch((error) => log.error("Feedback memory worker failed", { error: String(error) }))
        .finally(() => {
          background = undefined;
        });
  }
  async function stopDelivery() {
    shutdown.abort();
    await background;
  }
  return { deliverPending, startDelivery, stopDelivery };
}
