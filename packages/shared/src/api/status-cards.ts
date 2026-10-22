import { z } from "zod";
import { Actor } from "./actors";
import { TaskStatus } from "./tasks";
import { Id } from "../domain/slug";

/**
 * What a card watches: a structured filter over tasks.
 *
 * Structured rather than a saved search string, because the card has to re-evaluate it on a schedule and
 * compare the result with last time. A string would have to be parsed every refresh and would change
 * meaning the day the parser does.
 */
export const StatusCardQuery = z
  .object({
    statuses: z.array(TaskStatus).max(8).default([]),
    assigneeId: Id.nullable().default(null),
    projectId: Id.nullable().default(null),
    goalId: Id.nullable().default(null),
    labelIds: z.array(Id).max(10).default([]),
    /** Only tasks that are stopped. The question "what is stuck" is the one a card is most often made for. */
    blockedOnly: z.boolean().default(false),
  })
  .meta({ id: "StatusCardQuery" });
export type StatusCardQuery = z.infer<typeof StatusCardQuery>;

export const STATUS_CARD_STATES = ["active", "paused", "error"] as const;
export const StatusCardState = z.enum(STATUS_CARD_STATES);
export type StatusCardState = z.infer<typeof StatusCardState>;

export const STATUS_CARD_CHANGE_KINDS = ["joined", "left", "changed"] as const;
export const StatusCardChangeKind = z.enum(STATUS_CARD_CHANGE_KINDS);
export type StatusCardChangeKind = z.infer<typeof StatusCardChangeKind>;

export const StatusCardUpdate = z
  .object({
    id: Id,
    taskId: Id.nullable(),
    taskIdentifier: z.string().nullable(),
    changeKind: StatusCardChangeKind,
    detail: z.string(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "StatusCardUpdate" });
export type StatusCardUpdate = z.infer<typeof StatusCardUpdate>;

export const StatusCard = z
  .object({
    id: Id,
    title: z.string(),
    interestPrompt: z.string(),
    query: StatusCardQuery,
    state: StatusCardState,
    /** How many tasks the query matches right now. The card works whether or not anything has written about them. */
    matchCount: z.number().int().nonnegative(),
    /** What changed since the last refresh, newest first. Empty on a card that has just been made. */
    updates: z.array(StatusCardUpdate),
    /** Null when no model is configured. The card is still useful; only the prose is absent. */
    summary: z.string().nullable(),
    summaryAt: z.iso.datetime().nullable(),
    createdBy: Actor.nullable(),
    archivedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "StatusCard" });
export type StatusCard = z.infer<typeof StatusCard>;

export const StatusCardList = z.object({ items: z.array(StatusCard) }).meta({ id: "StatusCardList" });
export type StatusCardList = z.infer<typeof StatusCardList>;

export const StatusCardCreate = z
  .object({ title: z.string().min(1).max(120), interestPrompt: z.string().max(2000).default(""), query: StatusCardQuery })
  .meta({ id: "StatusCardCreate" });
export type StatusCardCreate = z.infer<typeof StatusCardCreate>;

export const StatusCardPatch = z
  .object({ title: z.string().min(1).max(120).optional(), interestPrompt: z.string().max(2000).optional(), query: StatusCardQuery.optional(), state: StatusCardState.optional() })
  .meta({ id: "StatusCardPatch" });
export type StatusCardPatch = z.infer<typeof StatusCardPatch>;

/** What a refresh found, which is the thing the card exists to tell somebody. */
export const StatusCardRefresh = z.object({ card: StatusCard, changed: z.number().int().nonnegative() }).meta({ id: "StatusCardRefresh" });
export type StatusCardRefresh = z.infer<typeof StatusCardRefresh>;

export const SUMMARY_SCOPE_KINDS = ["company", "project", "goal", "agent"] as const;
export const SummaryScopeKind = z.enum(SUMMARY_SCOPE_KINDS);
export type SummaryScopeKind = z.infer<typeof SummaryScopeKind>;

export const SummarySlot = z
  .object({
    scopeKind: SummaryScopeKind,
    scopeId: Id.nullable(),
    slotKey: z.string(),
    body: z.string(),
    revision: z.number().int().positive(),
    generatedAt: z.iso.datetime().nullable(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "SummarySlot" });
export type SummarySlot = z.infer<typeof SummarySlot>;

export const SummarySlotRevision = z.object({ revision: z.number().int().positive(), body: z.string(), createdAt: z.iso.datetime() }).meta({ id: "SummarySlotRevision" });
export type SummarySlotRevision = z.infer<typeof SummarySlotRevision>;

export const SummarySlotRevisionList = z.object({ items: z.array(SummarySlotRevision) }).meta({ id: "SummarySlotRevisionList" });
export type SummarySlotRevisionList = z.infer<typeof SummarySlotRevisionList>;

export const WriteSummarySlot = z.object({ body: z.string().max(20000) }).meta({ id: "WriteSummarySlot" });
export type WriteSummarySlot = z.infer<typeof WriteSummarySlot>;
