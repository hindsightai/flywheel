import { z } from "zod";
import { TaskPriority } from "../domain/priority";
import { Id } from "../domain/slug";
import { Actor } from "./actors";

export const InteractionKind = z.enum(["questions", "confirmation", "checkbox_confirmation", "item_verdicts", "suggested_tasks"]);
export type InteractionKind = z.infer<typeof InteractionKind>;

/** `withdrawn` is the asking agent taking it back. Paperclip also has `cancel` and `skip`; both are dropped under standing rule 2 (Decisions), and nothing replaces them. */
export const InteractionStatus = z.enum(["pending", "answered", "accepted", "rejected", "withdrawn"]);
export type InteractionStatus = z.infer<typeof InteractionStatus>;

/** How the answer reached the agent. `not_applicable` for pending and withdrawn rows. */
export const DeliveryStatus = z.enum(["not_applicable", "pending", "delivered", "failed"]);
export type DeliveryStatus = z.infer<typeof DeliveryStatus>;

const Key = z.string().trim().min(1).max(64);
const Label = z.string().trim().min(1).max(200);
const Prompt = z.string().trim().min(1).max(4000);

export const QuestionOption = z.object({ id: Key, label: Label, description: z.string().max(1000).optional() });
export const Question = z
  .object({
    id: Key,
    prompt: Prompt,
    selectionMode: z.enum(["single", "multi"]).default("single"),
    required: z.boolean().default(true),
    allowOther: z.boolean().default(false),
    options: z.array(QuestionOption).max(20),
  })
  .refine((q) => q.options.length > 0 || q.allowOther, "A question needs options or free text");
export const QuestionsPayload = z.object({ questions: z.array(Question).min(1).max(10) });

export const ConfirmationPayload = z.object({
  prompt: Prompt,
  details: z.string().max(20000).default(""),
  acceptLabel: Label.default("Approve"),
  rejectLabel: Label.default("Decline"),
  rejectRequiresReason: z.boolean().default(false),
});

export const CheckboxPayload = ConfirmationPayload.extend({
  options: z.array(QuestionOption).min(1).max(200),
  defaultSelectedOptionIds: z.array(Key).default([]),
  minSelected: z.number().int().min(0).default(0),
  maxSelected: z.number().int().min(1).optional(),
});

export const VerdictItem = z.object({ id: Key, label: Label, description: z.string().max(4000).optional(), href: z.url().optional() });
export const ItemVerdictsPayload = z.object({
  prompt: Prompt,
  items: z.array(VerdictItem).min(1).max(100),
  verdicts: z.array(z.enum(["approve", "reject", "defer"])).min(1).default(["approve", "reject", "defer"]),
  requireReasonOn: z.array(z.enum(["approve", "reject", "defer"])).default(["reject"]),
});

export const SuggestedTask = z.object({
  clientKey: Key,
  title: z.string().trim().min(1).max(200),
  description: z.string().max(50000).default(""),
  priority: TaskPriority.default(0),
  assignee: Actor.nullable().default(null),
  projectId: Id.nullable().default(null),
  parentClientKey: Key.nullable().default(null),
});
export const SuggestedTasksPayload = z.object({ prompt: Prompt.default("Create these tasks?"), tasks: z.array(SuggestedTask).min(1).max(50) });
/** The one payload the server reads back field by field: an accepted suggestion becomes a real task. */
export type SuggestedTasksPayload = z.infer<typeof SuggestedTasksPayload>;

/** One create body for every kind; the payload is validated against the kind. */
export const InteractionCreate = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("questions"), title: Label, payload: QuestionsPayload }),
    z.object({ kind: z.literal("confirmation"), title: Label, payload: ConfirmationPayload }),
    z.object({ kind: z.literal("checkbox_confirmation"), title: Label, payload: CheckboxPayload }),
    z.object({ kind: z.literal("item_verdicts"), title: Label, payload: ItemVerdictsPayload }),
    z.object({ kind: z.literal("suggested_tasks"), title: Label, payload: SuggestedTasksPayload }),
  ])
  .meta({ id: "InteractionCreate" });
export type InteractionCreate = z.infer<typeof InteractionCreate>;
export type InteractionCreateInput = z.input<typeof InteractionCreate>;

export const Answer = z.object({ questionId: Key, optionIds: z.array(Key).default([]), otherText: z.string().trim().max(4000).optional() });
export const InteractionRespond = z.object({ answers: z.array(Answer).min(1).max(10) }).meta({ id: "InteractionRespond" });
export type InteractionRespond = z.infer<typeof InteractionRespond>;

/** `note` is the person's own words beside a yes. A setup confirmation keeps them as its answer. */
export const InteractionAccept = z
  .object({ selectedOptionIds: z.array(Key).optional(), selectedClientKeys: z.array(Key).optional(), note: z.string().trim().max(4000).optional() })
  .meta({ id: "InteractionAccept" });
export type InteractionAccept = z.infer<typeof InteractionAccept>;

export const InteractionReject = z.object({ reason: z.string().trim().max(4000).default("") }).meta({ id: "InteractionReject" });
export type InteractionReject = z.infer<typeof InteractionReject>;

export const Verdict = z.object({ id: Key, verdict: z.enum(["approve", "reject", "defer"]), reason: z.string().trim().max(4000).default("") });
export const InteractionVerdicts = z.object({ verdicts: z.array(Verdict).min(1).max(100) }).meta({ id: "InteractionVerdicts" });
export type InteractionVerdicts = z.infer<typeof InteractionVerdicts>;

export const TaskInteraction = z
  .object({
    id: Id,
    companyId: Id,
    taskId: Id,
    kind: InteractionKind,
    status: InteractionStatus,
    title: Label,
    payload: z.record(z.string(), z.unknown()),
    result: z.record(z.string(), z.unknown()).nullable(),
    requestedByAgentId: Id.nullable(),
    sourceRunId: Id.nullable(),
    resolvedBy: Actor.nullable(),
    resolvedAt: z.iso.datetime().nullable(),
    delivery: DeliveryStatus,
    deliveredAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "TaskInteraction" });
export type TaskInteraction = z.infer<typeof TaskInteraction>;

export const TaskInteractionList = z.object({ items: z.array(TaskInteraction) }).meta({ id: "TaskInteractionList" });
export type TaskInteractionList = z.infer<typeof TaskInteractionList>;
