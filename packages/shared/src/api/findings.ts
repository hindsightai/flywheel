import { z } from "zod";
import { Id } from "../domain/slug";
import { Actor } from "./actors";

/**
 * P10b: a fact the company has established, with where it was read and when.
 *
 * Evidence is company knowledge rather than a run's notes: a key result that rests on a finding can be checked
 * again by anybody, and the Boss can read what the numbers were built on. `confidence` is about a *fact*, not a
 * guess — something the company does not know belongs in an assumption, not here with a 1.
 */
const FindingStatement = z.string().trim().min(1).max(1000);
/** What the fact is about, in a few words, so a list of findings reads without opening each one. */
const AppliesTo = z.string().trim().min(1).max(80);
const Confidence = z.number().int().min(1).max(5);
/** Long enough for a real query string; the column is `text`, the cap is the wire's. */
const SourceUrl = z.url().max(2048);

export const Finding = z
  .object({
    id: Id,
    companyId: Id,
    statement: FindingStatement,
    /** Empty when the fact came from somewhere that is not a page — the Boss's words in a meeting, a document in the company. */
    sourceUrl: z.string().max(2048),
    sourceDocumentId: Id.nullable(),
    appliesTo: AppliesTo,
    /** When the fact was read, not when the row was written: a platform rule read in March is evidence about March. */
    retrievedAt: z.iso.datetime(),
    confidence: Confidence,
    establishedBy: Actor.nullable(),
    /**
     * D9: a fact that has gone out of date is never edited in place. This points at the finding that replaced it,
     * which is what makes every key result resting on this one read as *stale*.
     */
    supersededById: Id.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Finding" });
export type Finding = z.infer<typeof Finding>;

export const FindingCreate = z
  .object({
    statement: FindingStatement,
    appliesTo: AppliesTo,
    confidence: Confidence,
    sourceUrl: SourceUrl.optional(),
    sourceDocumentId: Id.optional(),
    /** Omitted means now, stamped by the server: a fact recorded with no date is a fact read today. */
    retrievedAt: z.iso.datetime().optional(),
    /**
     * The finding this one replaces. The server sets the old row's `supersededById` rather than editing it, so the
     * chain from an old number to the fact it was built on survives the refresh (D9).
     */
    supersedesId: Id.optional(),
  })
  .meta({ id: "FindingCreate" });
export type FindingCreate = z.infer<typeof FindingCreate>;
export type FindingCreateInput = z.input<typeof FindingCreate>;

export const FindingList = z.object({ items: z.array(Finding) }).meta({ id: "FindingList" });
export type FindingList = z.infer<typeof FindingList>;
