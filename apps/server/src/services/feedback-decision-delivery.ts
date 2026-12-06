import { and, eq, lte, sql } from "drizzle-orm";
import { feedbackDecisions as bindings, rules, type Database } from "@hindsight-os/db";
import type { FeedbackDecisionReport } from "@hindsight-os/shared";
import { findCompanyById } from "../repos/companies";
import type { Logger } from "../log";
import { appliedEffect, appendReport, feedbackTags, latestReport, shareableNote } from "./feedback-decisions";
import { TOOL_SET_TO_ALLOW, TOOL_SET_TO_ALLOW_EARLIER } from "./rules";
import type { PersonNotes } from "./person-notes";
import type { TeamBanks } from "./team-banks";

function content(report: FeedbackDecisionReport) {
  return [
    "Feedback from " + report.speaker + " (" + report.at + ")",
    report.quote,
    "Original: " + report.sourceId,
    ...report.entries.map((e) =>
      [
        "## " + e.change,
        e.scope + " · " + e.status,
        "Decided by " + e.decidedBy + " (" + e.decidingId + "): " + e.decisionQuote,
        "Reason: " + e.reason,
        "Applied by: " + (e.appliedBy ?? "Pending"),
        "Change entry: " + e.entryId,
        "Evidence: " + e.evidence,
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
      count += await db.transaction(async (tx) => {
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
        for (const e of report.entries.filter((e) => e.status === "pending" && e.effect.kind === "rule")) {
          const [row] = await tx
            .select()
            .from(rules)
            .where(
              and(eq(rules.companyId, b.companyId), eq(rules.businessFunctionId, b.functionId), eq(rules.replacesRuleId, e.effect.id)),
            );
          if (!row) continue;
          const applied =
            row.status === "active" ||
            (row.status === "dropped" && !!row.reason && [TOOL_SET_TO_ALLOW, TOOL_SET_TO_ALLOW_EARLIER].includes(row.reason));
          e.status = applied ? "applied" : "refused";
          e.appliedBy = applied ? row.createdById : null;
          e.evidence = "rule:" + row.id;
          e.change = row.text;
          changed = true;
        }
        for (const e of report.entries.filter((e) => e.status === "pending" && e.effect.kind === "held_skill")) {
          const verified = await appliedEffect(tx, b, e, new Date(report.at));
          if (verified.status !== "pending") {
            Object.assign(e, verified);
            changed = true;
          }
        }
        if (changed) {
          const [current] = await tx.select().from(bindings).where(eq(bindings.id, id)).for("update");
          if (current?.revision !== b.revision) return 0;
          b.revision = await appendReport(tx, b, report);
        }
        const stillPending = report.entries.some((e) => e.status === "pending");
        const key = and(eq(bindings.id, b.id), eq(bindings.revision, b.revision));
        const later = new Date(now.getTime() + 60_000);
        try {
          const note = await notes.readNoteWithin(tx, { companyId: b.companyId, sourceId: b.sourceId });
          const eligible = b.revision > b.delivered && report.entries.some((e) => e.status === "applied" && e.scope === "ongoing");
          if (!eligible || !note || !(await shareableNote(tx, note))) {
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
              timestamp: report.at,
              tags: feedbackTags(
                b.teamId,
                b.functionId,
                report.entries.filter((e) => e.scope === "ongoing" && e.status === "applied").flatMap((e) => e.stageIds),
              ),
              metadata: {
                decision_id: id,
                source_id: b.sourceId,
                decision_time: report.at,
                local_revision: String(b.revision),
                source_refs: JSON.stringify(report.entries.map((e) => e.evidence)),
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
