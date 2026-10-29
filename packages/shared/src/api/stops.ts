import { z } from "zod";
import { Id, Slug } from "../domain/slug";
import { StopSetting } from "./solutions";

/**
 * A stop: one act that waits for a person.
 *
 * The solution declares the act and where the setting starts. The function holds the current setting, and a
 * person moves it. `canLoosenTo` is where it may move, in order; an empty list never loosens.
 */

export const Stop = z
  .object({
    id: Id,
    companyId: Id,
    businessFunctionId: Id,
    /** Stable, unique inside the function. An act path names the stop by this. */
    actKey: Slug,
    /** The act, in the words a person reads: `Publish to YouTube`. */
    act: z.string(),
    setting: StopSetting,
    /** One in this many waits, when the setting is `a_sample`. */
    sampleOneIn: z.number().int(),
    /** Where the setting may move, in order. Empty means it never loosens. */
    canLoosenTo: z.array(StopSetting),
    /** Approvals with no change asked, in a row. A change asked sets it back to zero. */
    cleanInARow: z.number().int(),
    /** How many times a person asked for a change or refused. */
    changesAsked: z.number().int(),
    /** When the product last offered to loosen this stop. Null until it has offered once. */
    lastOfferedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Stop" });
export type Stop = z.infer<typeof Stop>;

export const StopList = z.object({ items: z.array(Stop) }).meta({ id: "StopList" });
export type StopList = z.infer<typeof StopList>;

/**
 * A person moves one stop's setting.
 *
 * The server refuses a loosening the solution never offered, and allows a tightening to `every_one` whatever
 * `canLoosenTo` says. So the body carries the setting and nothing else: the rule lives on the server.
 */
export const StopSettingUpdate = z.object({ setting: StopSetting }).meta({ id: "StopSettingUpdate" });
export type StopSettingUpdate = z.infer<typeof StopSettingUpdate>;

/**
 * What the server answers an act path that asks whether it may act.
 *
 * `allow` is a stop set to `never`, or no stop on that act at all. `sample_allow` is a sampled stop letting
 * this one through, which an act path treats as `allow` and a log can tell apart. `wait` opens the approval
 * and refuses the act.
 */
export const STOP_DECISIONS = ["allow", "sample_allow", "wait"] as const;
export const StopDecision = z.enum(STOP_DECISIONS);
export type StopDecision = z.infer<typeof StopDecision>;
