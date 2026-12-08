import { appliedEffect, visibleReport } from "./feedback-decision-evidence";
import { shareableNote } from "./feedback-decision-scope";
import { and, eq, lte, sql } from "drizzle-orm";
import { feedbackDecisions as bindings, type Database } from "@hindsight-os/db";
import type { FeedbackDecisionReport } from "@hindsight-os/shared";
import { findCompanyById } from "../repos/companies";
import type { Logger } from "../log";
import { appendReport, feedbackTags, latestReport } from "./feedback-decisions";
import { ValidationError } from "../errors";
import type { PersonNotes } from "./person-notes";
import type { TeamBanks } from "./team-banks";

function content(report: FeedbackDecisionReport) {
  return [
    "Feedback from " + report.speaker + " (" + report.at + ")",
    report.quote,
    "Original: " + report.sourceId,
    ...report.entries.map((e) =>
      [
        "## " + (e.operation === "remove" ? "Removed: " : "") + e.change,
        e.scope + " · " + e.status,
        "Decided by " + e.decidedBy + " (" + e.decidingId + "): " + e.decisionQuote,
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
          const [b] = await tx
            .select()
            .from(bindings)
            .where(and(eq(bindings.id, id), lte(bindings.nextDelivery, now)));
          if (!b) return 0;
          const report = await latestReport(tx, b);
          if (!report) return 0;
          let changed = false;
          for (const entry of report.entries.filter((e) => e.status === "pending")) {
            try {
              const verified = await appliedEffect(tx, b, entry, new Date(report.at), true);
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
              return appendReport(writer, current, report);
            });
            if (settled === null) return 0;
            b.revision = settled;
          }
          const stillPending = report.entries.some((e) => e.status === "pending");
          const key = and(eq(bindings.id, b.id), eq(bindings.revision, b.revision));
          const later = new Date(now.getTime() + 60_000);
          try {
            const note = await notes.readNoteWithin(tx, { companyId: b.companyId, sourceId: b.sourceId });
            const eligible = b.revision > b.delivered && report.entries.some((e) => e.status === "applied" && e.scope === "ongoing");
            if (!eligible || !note || !(await shareableNote(tx, note)) || !(await visibleReport(tx, b, report))) {
              await tx
                .update(bindings)
                .set({ nextDelivery: stillPending ? later : null })
                .where(key);
              return 0;
            }
            const company = await findCompanyById(tx, b.companyId);
            const target = company && (await banks.ofTeamId(company, b.teamId));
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
                  report.entries.filter((e) => e.scope === "ongoing" && e.status === "applied").flatMap((e) => e.stageIds),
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
          // If capture advanced while we wrote, keep the new revision scheduled.
          await tx
            .update(bindings)
            .set({
              delivered: b.revision,
              nextDelivery: sql`case when ${bindings.revision} = ${b.revision} then ${stillPending ? later.toISOString() : null}::timestamptz else ${bindings.nextDelivery} end`,
            })
            .where(eq(bindings.id, id));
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
