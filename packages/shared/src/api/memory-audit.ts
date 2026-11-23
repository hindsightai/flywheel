import { z } from "zod";
import { Id } from "../domain/slug";

/**
 * Spec §9.1 and plan Task G1: every write has a reader. Once a week the server counts the notes of a skill that no
 * lesson used for 30 days while the lesson updates were on. The system page shows each one as a fault. A fault says
 * who can act: the person, or the server, which tracks a fault that the person cannot fix.
 *
 * The check of saved memories that no read could return is for the server only. It writes a log warning and is not
 * part of a count.
 */

/** Who can act on a fault. `system`: the person can do nothing, and the server tracks it. */
export const MemoryFaultOwner = z.enum(["person", "system"]);
export type MemoryFaultOwner = z.infer<typeof MemoryFaultOwner>;

/**
 * Why no lesson reads the inputs of a skill. The count runs only while the lesson updates are on.
 * - `waiting_for_answer`: new lessons wait for the person's answer on a task.
 * - `not_used`: an update read the inputs, or will read them, and no lesson uses them yet.
 */
export const UnusedInputsCause = z.enum(["waiting_for_answer", "not_used"]);
export type UnusedInputsCause = z.infer<typeof UnusedInputsCause>;

/**
 * Inputs of one skill that no lesson used for more than 30 days while the lesson updates were on. The inputs of an
 * agent's own lessons are not counted: no update makes those lessons yet.
 */
export const UnusedInputsFault = z
  .object({
    kind: z.literal("unused_inputs"),
    owner: MemoryFaultOwner,
    target: z.object({ kind: z.literal("skill"), id: Id, name: z.string() }),
    counts: z.object({ note: z.number().int().nonnegative(), finding: z.number().int().nonnegative(), reflection: z.number().int().nonnegative(), evidence: z.number().int().nonnegative() }),
    oldestAt: z.iso.datetime(),
    cause: UnusedInputsCause,
    /** `waiting_for_answer`: the task that holds the question. Null for every other cause. */
    task: z.object({ identifier: z.string(), title: z.string() }).nullable(),
    /** `not_used`: when the server last tried to update the lessons. Null when it never tried. */
    triedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "UnusedInputsFault" });
export type UnusedInputsFault = z.infer<typeof UnusedInputsFault>;

/** One weekly count. */
export const MemoryAuditResult = z
  .object({ ranAt: z.iso.datetime(), faults: z.array(UnusedInputsFault) })
  .meta({ id: "MemoryAuditResult" });
export type MemoryAuditResult = z.infer<typeof MemoryAuditResult>;

/** What the system page reads: the newest count, and when the next one runs. Each is null before the first. */
export const MemoryAudit = z
  .object({ latest: MemoryAuditResult.nullable(), nextAt: z.iso.datetime().nullable() })
  .meta({ id: "MemoryAudit" });
export type MemoryAudit = z.infer<typeof MemoryAudit>;
