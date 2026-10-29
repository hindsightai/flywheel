import { and, eq } from "drizzle-orm";
import { caseEvents, caseTaskLinks, cases, deliverableTypes, newId, type Database, type Executor } from "@hindsight-os/db";
import { slugify, type ApprovalEffect, type SolutionStop, type Stop, type StopDecision, type StopSetting } from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import * as repo from "../repos/stops";
import type { ApprovalService } from "./approvals";

export interface StopServiceDeps {
  db: Database;
  log: Logger;
  /** Where a stop that waits puts the act: an approval carrying the effect, for a person to decide. */
  approvals: Pick<ApprovalService, "createWithin">;
}

/**
 * The act key a function with no deliverable type stops at.
 *
 * Spec section 9, the first starting default: a function with no deliverable stops before it changes anything.
 * The key is named here so the default and the act path read the same key.
 */
export const ANY_CHANGE = "any-change";

/**
 * The act key a function that works with somebody outside the company stops at.
 *
 * Spec section 9, the second starting default: a function that talks to a customer stops before the first
 * message.
 */
export const FIRST_MESSAGE = "first-message";

/** How strict each setting is. A move to a stricter setting is always allowed; `canLoosenTo` restricts the rest. */
const STRICTNESS: Record<StopSetting, number> = { every_one: 2, a_sample: 1, never: 0 };

/** The setting in the words a person reads. The refusal on the timeline uses these. */
const IN_WORDS: Record<StopSetting, string> = { every_one: "every one", a_sample: "a sample", never: "never" };

/**
 * Where a work item sits in its function's sequence, read from its identifier.
 *
 * `GGA-14` is the fourteenth work item of that pipeline, and the number is allocated under a row lock, so it
 * is the one count already in the row. Null for an identifier with no number on the end.
 */
export function positionOf(identifier: string): number | null {
  const last = identifier.split("-").at(-1) ?? "";
  if (!/^\d+$/.test(last)) return null;
  return Number(last);
}

/**
 * The act key one work item's act falls under.
 *
 * A deliverable type names the act that finishes one, as `publish`. So the type's `completedBy` is the act key,
 * and the solution's `publish` stop and the type's `publish` act are the same act without a table to join them.
 * A work item with no type, or a type nothing completes, falls under the any-change default.
 */
export function actKeyOf(completedBy: string | null): string {
  if (!completedBy) return ANY_CHANGE;
  const derived = slugify(completedBy);
  return derived === "" ? ANY_CHANGE : derived;
}

/**
 * Stops: the acts a function waits on a person for.
 *
 * A stop is an act that waits for a person. The solution declares the act, where the setting starts, and where
 * it may move. This service holds the current setting, answers whether an act may go ahead, and keeps the
 * record the offer to loosen rests on.
 *
 * Two rules hold the rest up.
 *
 * The server refuses the act, not the agent. An act that runs into an `every_one` stop opens the approval that
 * carries it and gets a 409 naming the stop. The refusal is a sentence a person reads on the work item.
 *
 * A person moves a setting, and nothing else does. `setSetting` refuses a loosening the solution never offered,
 * even from a signed-in person. There is no job and no threshold here that moves a setting by itself.
 */
export function createStopService(deps: StopServiceDeps) {
  const { db, log } = deps;

  function stopOr404(row: repo.StopRow | null, functionId: string, actKey: string): repo.StopRow {
    if (!row) throw new NotFoundError("This function has no stop on that act", { businessFunctionId: functionId, actKey });
    return row;
  }

  /** Write one stop, on the caller's transaction. `instantiate()` writes one per STOPS AT line. */
  async function createWithin(tx: Executor, companyId: string, businessFunctionId: string, declared: SolutionStop): Promise<Stop> {
    const row = await repo.insertStop(tx, {
      id: newId(),
      companyId,
      businessFunctionId,
      actKey: declared.key,
      act: declared.act,
      setting: declared.startsAt,
      canLoosenTo: [...declared.canLoosenTo],
    });
    return repo.toStop(row);
  }

  async function listForFunctionWithin(tx: Executor, companyId: string, businessFunctionId: string): Promise<Stop[]> {
    return (await repo.listStops(tx, companyId, businessFunctionId)).map(repo.toStop);
  }

  async function getWithin(tx: Executor, companyId: string, businessFunctionId: string, actKey: string): Promise<Stop | null> {
    const row = await repo.findStop(tx, companyId, businessFunctionId, actKey);
    return row ? repo.toStop(row) : null;
  }

  /**
   * Move one stop's setting, on the caller's transaction.
   *
   * A move to a stricter setting is always allowed: a person may take any stop back to `every_one` whatever
   * the solution offered. A move to a looser setting has to be in `canLoosenTo`, and a stop with an empty list
   * never loosens. The YouTube `change-the-strategy` stop is that case.
   */
  async function setSettingWithin(tx: Executor, companyId: string, businessFunctionId: string, actKey: string, setting: StopSetting): Promise<Stop> {
    const row = stopOr404(await repo.findStop(tx, companyId, businessFunctionId, actKey), businessFunctionId, actKey);
    const looser = STRICTNESS[setting] < STRICTNESS[row.setting];
    if (looser && !row.canLoosenTo.includes(setting)) {
      const offered = row.canLoosenTo.map((value) => IN_WORDS[value]).join(", ");
      const message = offered === "" ? `${row.act} never loosens` : `${row.act} loosens to ${offered}, and nothing else`;
      throw new ValidationError(message, { field: "setting", actKey, canLoosenTo: row.canLoosenTo });
    }
    const updated = await repo.updateStop(tx, row.id, { setting });
    return repo.toStop(stopOr404(updated, businessFunctionId, actKey));
  }

  /** One approval with no change asked. The count the offer rests on goes up by one. */
  async function recordCleanWithin(tx: Executor, companyId: string, businessFunctionId: string, actKey: string): Promise<Stop> {
    const row = stopOr404(await repo.findStop(tx, companyId, businessFunctionId, actKey), businessFunctionId, actKey);
    const updated = await repo.countOneClean(tx, row.id);
    return repo.toStop(stopOr404(updated, businessFunctionId, actKey));
  }

  /**
   * One request for a change, or one refusal.
   *
   * It sets `cleanInARow` to zero. Without the reset the offer to loosen could rest on 23 approvals and 11
   * rejections, which is a record nobody can read.
   */
  async function recordChangeWithin(tx: Executor, companyId: string, businessFunctionId: string, actKey: string): Promise<Stop> {
    const row = stopOr404(await repo.findStop(tx, companyId, businessFunctionId, actKey), businessFunctionId, actKey);
    const updated = await repo.countOneChange(tx, row.id);
    return repo.toStop(stopOr404(updated, businessFunctionId, actKey));
  }

  /**
   * Count one decision on one stop, by the stop's id, on the caller's transaction.
   *
   * P5.2: the approval a stop opened carries the stop's id in its payload. So the count reaches the stop from
   * the decision without reading the work item again, and it still reaches it when the work item is gone.
   *
   * Null when the stop is gone. A deleted business function takes its stops with it, and a decision on an
   * approval it left behind has nothing to count.
   */
  async function recordDecisionWithin(tx: Executor, companyId: string, stopId: string, decision: "clean" | "change"): Promise<Stop | null> {
    const row = await repo.findStopById(tx, companyId, stopId);
    if (!row) return null;
    const updated = decision === "clean" ? await repo.countOneClean(tx, row.id) : await repo.countOneChange(tx, row.id);
    return updated ? repo.toStop(updated) : null;
  }

  /**
   * May this act go ahead?
   *
   * `allow` for an act with no stop on it, and for a stop set to `never`. `wait` for a stop set to `every_one`.
   * A sampled stop reads the work item's position in its function's sequence: one in N waits and the rest go.
   *
   * A sampled stop with no work item to place waits. A sample that cannot say which one in five this is has to
   * ask, because the alternative is letting every act through on a stop a person set to wait on some of them.
   */
  async function checkWithin(tx: Executor, companyId: string, businessFunctionId: string, actKey: string, caseId: string | null): Promise<StopDecision> {
    const row = await repo.findStop(tx, companyId, businessFunctionId, actKey);
    if (!row || row.setting === "never") return "allow";
    if (row.setting === "every_one") return "wait";
    const identifier = caseId === null ? null : ((await tx.select({ identifier: cases.identifier }).from(cases).where(and(eq(cases.companyId, companyId), eq(cases.id, caseId))).limit(1))[0]?.identifier ?? null);
    const position = identifier === null ? null : positionOf(identifier);
    if (position === null) return "wait";
    return position % row.sampleOneIn === 0 ? "wait" : "sample_allow";
  }

  /**
   * The tasks doing this work item's work. The approval links to them, so the review queue shows the step.
   *
   * No company in the query: `case_task_links` has no company column, and the caller has already read the
   * work item under its company.
   */
  async function taskIdsOf(tx: Executor, caseId: string): Promise<string[]> {
    const rows = await tx.select({ taskId: caseTaskLinks.taskId }).from(caseTaskLinks).where(eq(caseTaskLinks.caseId, caseId));
    return rows.map((row) => row.taskId).slice(0, 20);
  }

  /**
   * The gate every act path on a work item goes through before it acts.
   *
   * A person's act is never stopped. A stop waits for a person, and the person is already here: stopping the
   * Boss from finishing his own work item would ask him to approve himself.
   *
   * On `wait` it opens the approval that carries the act, writes the refusal on the work item's timeline, and
   * throws the 409. The approval and the timeline entry are written together, so a refused act always leaves
   * both. The throw comes after the transaction commits, because a throw inside it would undo them.
   */
  async function guard(companyId: string, caseId: string, actor: RequestActor | null): Promise<StopDecision> {
    if (actor?.kind !== "agent") return "allow";
    const [row] = await db
      .select({ businessFunctionId: cases.businessFunctionId, identifier: cases.identifier, title: cases.title, completedBy: deliverableTypes.completedBy })
      .from(cases)
      .leftJoin(deliverableTypes, eq(deliverableTypes.id, cases.deliverableTypeId))
      .where(and(eq(cases.companyId, companyId), eq(cases.id, caseId)))
      .limit(1);
    if (!row?.businessFunctionId) return "allow";
    const businessFunctionId = row.businessFunctionId;
    const actKey = actKeyOf(row.completedBy ?? null);
    const stop = await repo.findStop(db, companyId, businessFunctionId, actKey);
    const decision = await checkWithin(db, companyId, businessFunctionId, actKey, caseId);
    if (decision !== "wait" || !stop) return decision;

    const sentence = `${stop.act} waits for a person. The stop is set to ${IN_WORDS[stop.setting]}.`;
    const effect: ApprovalEffect = { kind: "publish_deliverable", caseId };
    const approval = await db.transaction(async (tx) => {
      const opened = await deps.approvals.createWithin(
        tx,
        companyId,
        {
          title: `${stop.act}: ${row.identifier}`,
          rationale: sentence,
          payload: { stopId: stop.id, actKey, caseId },
          subject: { kind: "task_action", action: stop.act, taskIdentifier: row.identifier, taskTitle: row.title, taskId: null },
          taskIds: await taskIdsOf(tx, caseId),
          effect,
        },
        { kind: "agent", id: actor.id },
      );
      // The refusal, as a sentence on the work item. A note rather than an event kind of its own: the timeline
      // renders a note's words, and a person reading the work item needs the sentence more than a new kind.
      await tx.insert(caseEvents).values({
        id: newId(),
        companyId,
        caseId,
        kind: "note",
        data: { body: sentence, stopId: stop.id, actKey, setting: stop.setting, approvalId: opened.id, refused: true },
        actorKind: "agent",
        actorId: actor.id,
      });
      return opened;
    });
    log.info("an act waited at a stop", { companyId, caseId, businessFunctionId, actKey, setting: stop.setting, approvalId: approval.id });
    throw new ConflictError(`${sentence} It waits for approval ${approval.id}.`, { code: "stopped", actKey, setting: stop.setting, approvalId: approval.id, caseId });
  }

  return {
    createWithin,
    listForFunctionWithin,
    getWithin,
    setSettingWithin,
    recordCleanWithin,
    recordChangeWithin,
    recordDecisionWithin,
    checkWithin,
    guard,

    listForFunction(companyId: string, businessFunctionId: string): Promise<Stop[]> {
      return listForFunctionWithin(db, companyId, businessFunctionId);
    },

    get(companyId: string, businessFunctionId: string, actKey: string): Promise<Stop | null> {
      return getWithin(db, companyId, businessFunctionId, actKey);
    },

    setSetting(companyId: string, businessFunctionId: string, actKey: string, setting: StopSetting): Promise<Stop> {
      return db.transaction((tx) => setSettingWithin(tx, companyId, businessFunctionId, actKey, setting));
    },

    recordClean(companyId: string, businessFunctionId: string, actKey: string): Promise<Stop> {
      return db.transaction((tx) => recordCleanWithin(tx, companyId, businessFunctionId, actKey));
    },

    recordChange(companyId: string, businessFunctionId: string, actKey: string): Promise<Stop> {
      return db.transaction((tx) => recordChangeWithin(tx, companyId, businessFunctionId, actKey));
    },

    /** The same answer as `checkWithin`, on its own read. The act paths call `guard`, which calls this. */
    check(companyId: string, businessFunctionId: string, actKey: string, caseId: string | null): Promise<StopDecision> {
      return checkWithin(db, companyId, businessFunctionId, actKey, caseId);
    },
  };
}

export type StopService = ReturnType<typeof createStopService>;
