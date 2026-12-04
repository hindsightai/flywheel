import { z } from "zod";
import { NorthStarBody, NorthStarStatement } from "../domain/north-star";
import { Id, Slug } from "../domain/slug";

const Title = z.string().trim().min(1).max(200);

/**
 * How many characters of one argument a held tool call keeps for the person to read. A request made before
 * 2026-11-06 kept 500. The call itself always sends the whole argument.
 */
export const ARGUMENT_PREVIEW_CHARS = 4000;
/** The cut that requests made before 2026-11-06 used. */
export const OLD_ARGUMENT_PREVIEW_CHARS = 500;

/** A north star as a card shows it: the line, the fuller text, and the name of each measure in order. */
const NorthStarShown = z.object({ statement: NorthStarStatement, body: NorthStarBody.nullable(), measures: z.array(z.object({ key: Slug, name: z.string().min(1).max(200) })).min(1) });

/**
 * What is actually being approved, in a form the web can render as the thing itself (roadmap allowed enhancement 2).
 * The subject is typed, and the one shape that cannot be rendered says so. `payload` stays for the machinery (ids, the
 * agent to activate, the policy to raise); `subject` is what a person reads.
 */
export const ApprovalSubject = z
  .discriminatedUnion("kind", [
    /** A post as it will appear: the body, the image, the account it goes out from, and when. */
    z.object({
      kind: z.literal("post"),
      body: z.string().max(20000),
      imageUrl: z.url().nullable().default(null),
      /** The destination as the agent names it ("linkedin:acme"), not an internal id. */
      account: z.string().trim().min(1).max(200),
      scheduledAt: z.iso.datetime().nullable().default(null),
    }),
    /** A document, with the previous body when this revises one, so the web can mark what changed. */
    z.object({ kind: z.literal("document"), title: Title, documentType: z.string().trim().min(1).max(40).optional(), body: z.string().max(500000), previousBody: z.string().max(500000).nullable().default(null), documentId: Id.nullable().default(null) }),
    /**
     * Part 9, Task 9.3: a business function's plan, as the revision the lead asks the person to accept. The previous
     * body is the revision that the person last decided on, with its number, so the web can mark what changed since
     * then. Both are null before the first decision, also when the lead wrote the plan several times before it asked.
     */
    z.object({
      kind: z.literal("plan"),
      businessFunctionId: Id,
      documentId: Id,
      revisionNumber: z.number().int().min(1),
      title: Title,
      body: z.string().max(500000),
      previousBody: z.string().max(500000).nullable().default(null),
      previousRevisionNumber: z.number().int().min(1).nullable().default(null),
      /** The north star the boss confirmed, which the plan serves. Null on a request made before the card showed it. */
      northStar: NorthStarShown.nullable().default(null),
      /** The agents the lead hires next, as the lead gave them with the plan. Each has the name the card shows. */
      hires: z.array(z.object({ role: z.string().min(1).max(60), name: z.string().min(1).max(120) })).default([]),
    }),
    /** A north star as an agent proposes it, with the north star the function has now. Null for a function with none. */
    z.object({ kind: z.literal("north_star"), businessFunctionId: Id, proposed: NorthStarShown, current: NorthStarShown.nullable() }),
    /** An action on a task, in one sentence, with the task it acts on. */
    z.object({ kind: z.literal("task_action"), action: z.string().trim().min(1).max(500), taskIdentifier: z.string().trim().min(1).max(32), taskTitle: Title, taskId: Id.nullable().default(null) }),
    /** A hire: its name, role, title and charter. */
    z.object({ kind: z.literal("hire"), name: z.string().trim().min(1).max(120), role: z.string().trim().min(1).max(32), title: z.string().trim().min(1).max(120), charter: z.string().max(20000).default("") }),
    /** A tool call: what would be called, through which connection, and the arguments the operator will read. */
    z.object({ kind: z.literal("tool_call"), toolName: z.string().min(1).max(200), label: z.string().min(1).max(200).optional(), connectionName: z.string().min(1).max(120), argumentsPreview: z.array(z.object({ key: z.string().max(64), value: z.string().max(ARGUMENT_PREVIEW_CHARS) })).max(20), riskLevel: z.enum(["read", "write", "destructive"]) }),
    /** The honest fallback: the requester sent nothing renderable, and the card says so. */
    z.object({ kind: z.literal("unrenderable") }),
  ])
  .meta({ id: "ApprovalSubject" });
export type ApprovalSubject = z.infer<typeof ApprovalSubject>;
export type ApprovalSubjectInput = z.input<typeof ApprovalSubject>;
