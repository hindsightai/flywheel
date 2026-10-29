import { z } from "zod";
import { Id, Slug } from "../domain/slug";
import { StopSetting } from "./solutions";

/**
 * A stop: one act that waits for a person.
 *
 * The solution declares the act and where the setting starts. The function holds the current setting, and a
 * person moves it. `canLoosenTo` is where it may move, in order; an empty list never loosens.
 */

/** What the row holds. The offer to loosen is not stored: the server works it out from these fields. */
const StopRecord = z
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
  });
export type StopRecord = z.infer<typeof StopRecord>;

export const Stop = StopRecord.extend({
  /**
   * The setting the product offers to move this stop to, or null when it offers nothing.
   *
   * The server works it out from the record: enough approvals with no change in a row, and a looser setting the
   * solution declared. A person answers the offer. Nothing here moves a setting on its own.
   */
  offer: StopSetting.nullable(),
}).meta({ id: "Stop" });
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
 * A person answers the offer to loosen one stop.
 *
 * `yes` moves the setting to the one the offer named. `no` leaves the setting and the record as they are, and
 * the product waits before it asks again. The body carries no setting: the server offers one value, and a
 * person answering the question cannot name a different one.
 */
export const StopOfferAnswer = z.object({ answer: z.enum(["yes", "no"]) }).meta({ id: "StopOfferAnswer" });
export type StopOfferAnswer = z.infer<typeof StopOfferAnswer>;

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
