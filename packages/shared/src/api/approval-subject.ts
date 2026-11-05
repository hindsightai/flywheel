import { z } from "zod";
import { Id } from "../domain/slug";

const Title = z.string().trim().min(1).max(200);

/**
 * What is actually being approved, in a form the web can render as the thing itself (roadmap allowed enhancement 2).
 * Paperclip stores a free-form payload and renders field lists, so an approval about a post showed no post; here the
 * subject is typed, and the one shape that cannot be rendered says so. `payload` stays for the machinery (ids, the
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
    z.object({ kind: z.literal("document"), title: Title, body: z.string().max(500000), previousBody: z.string().max(500000).nullable().default(null), documentId: Id.nullable().default(null) }),
    /**
     * Part 9, Task 9.3: a business function's plan, as the revision the lead asks the person to accept. The previous
     * body is the revision before it, so the web can mark what changed.
     */
    z.object({
      kind: z.literal("plan"),
      businessFunctionId: Id,
      documentId: Id,
      revisionNumber: z.number().int().min(1),
      title: Title,
      body: z.string().max(500000),
      previousBody: z.string().max(500000).nullable().default(null),
    }),
    /** An action on a task, in one sentence, with the task it acts on. */
    z.object({ kind: z.literal("task_action"), action: z.string().trim().min(1).max(500), taskIdentifier: z.string().trim().min(1).max(32), taskTitle: Title, taskId: Id.nullable().default(null) }),
    /** A hire: Paperclip's HireAgentPayload fields, in this product's vocabulary. */
    z.object({ kind: z.literal("hire"), name: z.string().trim().min(1).max(120), role: z.string().trim().min(1).max(32), title: z.string().trim().min(1).max(120), charter: z.string().max(20000).default("") }),
    /** A tool call: what would be called, through which connection, and the arguments the operator will read. */
    z.object({ kind: z.literal("tool_call"), toolName: z.string().min(1).max(200), label: z.string().min(1).max(200).optional(), connectionName: z.string().min(1).max(120), argumentsPreview: z.array(z.object({ key: z.string().max(64), value: z.string().max(500) })).max(20), riskLevel: z.enum(["read", "write", "destructive"]) }),
    /** The honest fallback: the requester sent nothing renderable, and the card says so. */
    z.object({ kind: z.literal("unrenderable") }),
  ])
  .meta({ id: "ApprovalSubject" });
export type ApprovalSubject = z.infer<typeof ApprovalSubject>;
export type ApprovalSubjectInput = z.input<typeof ApprovalSubject>;
