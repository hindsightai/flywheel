import { rejectProjectScope } from "./retired-project-input";
import { SharedMessageDocument } from "./request-message";
import { ReviewOffer } from "./request-message";
import { z } from "zod";
import { CalendarDate } from "../domain/dates";
import { TaskPriority } from "../domain/priority";
import { Id } from "../domain/slug";
import { Actor } from "./actors";
import { BlockedReason } from "./blockers";
import { ChangeReasonKind } from "./change-reasons";
import { TaskInteraction } from "./interactions";
import { SourceTrust } from "./trust";

/** The nine, as a list as well as an enum: a filter row renders them and needs to iterate. */
export const TASK_STATUSES = ["triage", "backlog", "scheduled", "todo", "in_progress", "in_review", "blocked", "done", "cancelled"] as const;
export const TaskStatus = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof TaskStatus>;

/** Only parent-mode children hold their coordinator open. A structural link can be independent. */
export const ResultAudience = z.enum(["recipient", "team"]);
export type ResultAudience = z.infer<typeof ResultAudience>;
export const TaskReturnMode = z.enum(["parent", "record"]);
export type TaskReturnMode = z.infer<typeof TaskReturnMode>;

export const DelegationTransfer = z.object({
  expectedParentTaskId: Id,
  childTaskIds: z.array(Id).min(1),
  reason: z.string().trim().min(1).max(20000),
});
export type DelegationTransfer = z.infer<typeof DelegationTransfer>;

/** Declared in `domain/priority.ts` so `api/interactions.ts` can reach it without importing this module. */
export { TaskPriority };

/** `KEY-N`: a team or organization task key, a hyphen, and a 1-based number without leading zeros. */
export const TaskIdentifier = z.string().regex(/^[A-Z]{2,6}-[1-9][0-9]*$/, "Use the form KEY-N");
export type TaskIdentifier = z.infer<typeof TaskIdentifier>;

// Historical tasks can have longer titles. Preserve them when reading or moving records.
export const StoredTaskTitle = z.string().min(1);
export const TaskTitle = z.string().trim().min(1).max(200);
/** A type's field values, by field name. The server checks them against the type's field list. */
const TaskFields = z.record(z.string(), z.unknown());
const WaitingOn = z.string().trim().min(1).max(200);
const Resolution = z.string().trim().min(1).max(5000);
export const TaskDescription = z.string().max(50000);

/** The task must consult the resource from this access request using its own research question. */
export const RequiredResearchSource = z.object({ requestId: Id, question: z.string().trim().min(1).max(1500) });
export type RequiredResearchSource = z.infer<typeof RequiredResearchSource>;

const taskShape = {
  requiredSource: RequiredResearchSource.nullable().optional(),
  id: Id,
  /** Server-assigned default owner decision slot for this task. */
  defaultDecisionSlotId: Id.optional(),
  companyId: Id,
  teamId: Id.nullable().default(null),
  identifier: TaskIdentifier,
  title: StoredTaskTitle,
  description: TaskDescription,
  status: TaskStatus,
  priority: TaskPriority,
  assignee: Actor.nullable(),
  parentTaskId: Id.nullable(),
  returnMode: TaskReturnMode.optional(),
  dueDate: CalendarDate.nullable(),
  createdBy: Actor.nullable(),
  completedAt: z.iso.datetime().nullable(),
  /** P7 slice one: why the task is not moving, or null. The status is the workflow position; this is the sentence. */
  blockedReason: BlockedReason.nullable(),
  /**
   * P6b W10: the routine firing that wrote this task, when a routine did.
   *
   * The task list filters on it. In an organization that leans on routines, most of the list is their output. A
   * list that cannot separate work somebody asked for from work the clock asked for is unusable.
   */
  routineRunId: Id.nullable(),
  /** Part 3: the business function this work belongs to. Null for a task under no function. */
  businessFunctionId: Id.nullable(),
  /** The values of the type's fields. Empty for a task with no type. */
  fields: TaskFields,
  /** The work product this task is a step of. Null for a one-off task. */
  workProductId: Id.nullable(),
  /** The stage the work product was in when this task was created: the stage the task serves. */
  workProductStageId: Id.nullable(),
  /** The party outside the organization this work waits on, and since when. */
  waitingOn: z.string().nullable(),
  waitingSince: z.iso.datetime().nullable(),
  /** One sentence that says how the work finished. */
  resolution: z.string().nullable(),
  /** Part 4: the measure this work moves. Null for work somebody asked for, a deliverable, or a child. */
  movesMeasureId: Id.nullable(),
  /** The catalog slot a connect task came from. Null for every other task. */
  setupSlotKey: z.string().nullable(),
  /** The tool the person picked for that slot, by catalogue identity. Null until the person picks one. */
  setupToolIdentity: z.string().nullable(),
  /** Part 1: true for a setup task that holds nothing. It is under "Ways to do better", not on the board. */
  setupOptional: z.boolean(),
  /** When a scheduled task starts. The server moves it to `todo` then. Null for a task with no start time. */
  startsAt: z.iso.datetime().nullable(),
  /** The goal the work serves. Null for work that serves none. */
  goalId: Id.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

export const Task = z.object(taskShape).meta({ id: "Task" });
export type Task = z.infer<typeof Task>;

/** The most documents that 1 task holds as attached. */
const ATTACHED_DOCUMENTS_MAX = 20;
/** The documents that the maker attaches to a task, in the order of the maker. */
export const AttachedDocumentIds = z.array(Id).max(ATTACHED_DOCUMENTS_MAX);

/** 1 document that is attached to a task: its size, the day of its last change, and who attached it. */
export const AttachedDocument = z
  .object({ id: Id, key: z.string(), title: z.string(), chars: z.number().int().min(0), changedOn: CalendarDate, addedBy: Actor.nullable() })
  .meta({ id: "AttachedDocument" });
export type AttachedDocument = z.infer<typeof AttachedDocument>;

/** The count of the attached documents of 1 task. */
export const AttachedCount = z.object({ count: z.number().int().min(0) }).meta({ id: "AttachedCount" });
export type AttachedCount = z.infer<typeof AttachedCount>;

/** What a create or a change of a task answers: the task, with the count of its attached documents. */
export const TaskWritten = z.object({ ...taskShape, attached: AttachedCount }).meta({ id: "TaskWritten" });

/** The work product a task is a step of, named, with the stage it is in now. */
export const TaskWorkProduct = z
  .object({ id: Id, title: z.string(), typeLabel: z.string(), stageId: Id.nullable(), stageName: z.string().nullable() })
  .meta({ id: "TaskWorkProduct" });
export type TaskWorkProduct = z.infer<typeof TaskWorkProduct>;

/** PRD 4.4: the goal a task serves, as a card names it. `proposed` is true while the goal waits for a person's yes. */
export const TaskGoal = z
  .object({ id: Id, measureKey: z.string(), target: z.number(), endOn: CalendarDate, proposed: z.boolean() })
  .meta({ id: "TaskGoal" });
export type TaskGoal = z.infer<typeof TaskGoal>;

/**
 * What a task read adds to the task: its work product, and whether it waits on a person.
 *
 * `waitsOnPerson` is true for an `in_review` task with a pending request to a person, or with a person as the
 * assignee. The board puts it under "Waiting on you". The defaults let a client parse an older answer.
 */
const taskReadShape = {
  /** Verification at a work product’s configured final stage. */
  finalStageWait: z.object({
    policyId: Id, evidenceType: z.string(), revisionId: Id.nullable(), observationId: Id.nullable(),
    ownerId: Id, waitsOnBoss: z.boolean(), nextCheckAt: z.iso.datetime().nullable(),
  }).optional(),
  workProduct: TaskWorkProduct.nullable().default(null),
  waitsOnPerson: z.boolean().default(false),
  /** The goal the task serves. Null for a task that serves none. */
  goal: TaskGoal.nullable().default(null),
};

/** One task in a task list. */
export const TaskListItem = z.object({ ...taskShape, ...taskReadShape }).meta({ id: "TaskListItem" });
export type TaskListItem = z.infer<typeof TaskListItem>;

/** Card fields shared by the columns, grouped list and agent views. */
export const TaskBoardItem = TaskListItem.pick({
  id: true, identifier: true, title: true, status: true, assignee: true, blockedReason: true,
  routineRunId: true, startsAt: true, completedAt: true, updatedAt: true,
  workProduct: true, waitsOnPerson: true, goal: true, finalStageWait: true,
}).meta({ id: "TaskBoardItem" });
export type TaskBoardItem = z.infer<typeof TaskBoardItem>;
export const TaskBoardList = z.object({ items: z.array(TaskBoardItem), nextCursor: z.string().nullable() }).meta({ id: "TaskBoardList" });
export type TaskBoardList = z.infer<typeof TaskBoardList>;

/** The slice of a task other resources embed (parent and children, inbox-free feeds). */
/**
 * A conversation with one agent, which is a task that happens to be one (P6b W7).
 *
 * Its own list type rather than `TaskList`, because a chat list is not paged: a person has a handful of
 * conversations, and a `nextCursor` that is always null is a field that invites somebody to implement paging
 * for a list that does not need it.
 */
export const ChatList = z.object({ items: z.array(Task) }).meta({ id: "ChatList" });
export type ChatList = z.infer<typeof ChatList>;

export const TaskSummary = z
  .object({ id: Id, identifier: TaskIdentifier, title: StoredTaskTitle, status: TaskStatus, priority: TaskPriority, assignee: Actor.nullable(), blockedReason: BlockedReason.nullable() })
  .meta({ id: "TaskSummary" });
export type TaskSummary = z.infer<typeof TaskSummary>;

/** A child on its parent's page. `waitsFor` lists the open tasks that block it, so the page can name the next one. */
export const TaskChild = TaskSummary.extend({ returnMode: TaskReturnMode.optional(), waitsFor: z.array(Id) }).meta({ id: "TaskChild" });
export type TaskChild = z.infer<typeof TaskChild>;

/** `created_by` is the resolved current user, never part of the body. The identifier is allocated by the server. */
const TaskCreateShape = z
  .object({
    /** A user reserves task completion for their own acceptance. */
    requireAcceptance: z.boolean().optional(),
    delegateResearch: z.boolean().optional(),
    requiredSource: RequiredResearchSource.optional(),
    title: TaskTitle,
    description: TaskDescription.default(""),
    /** Roadmap P0: new tasks are actionable at once. `triage` stays a valid status for anything that needs sorting first. */
    status: TaskStatus.default("todo"),
    priority: TaskPriority.default(0),
    assignee: Actor.nullable().default(null),
    teamId: Id.optional(),
    parentTaskId: Id.nullable().default(null),
    returnMode: TaskReturnMode.optional(),
    resultAudience: ResultAudience.optional(),
    dueDate: CalendarDate.nullable().default(null),
    /** Part 3: the function this work belongs to. */
    businessFunctionId: Id.nullable().default(null),
    /** Retired: a task has no type. The server refuses a value and names create_work_product. */
    deliverableTypeId: Id.nullable().default(null),
    fields: TaskFields.default({}),
    /** The work product this task is a step of. The task serves the work product's current stage. */
    workProductId: Id.nullable().default(null),
    /** The documents that the prompt of this task marks in its list of documents. */
    documentIds: AttachedDocumentIds.default([]),
  });
export const TaskCreate = rejectProjectScope(TaskCreateShape, "projectId").meta({ id: "TaskCreate" });
export type TaskCreate = z.infer<typeof TaskCreate>;
export type TaskCreateInput = z.input<typeof TaskCreate>;
/** What a server-side create takes. The work fields are optional, so a caller that files no work names none. */
export type TaskCreateArgs = Omit<TaskCreate, "businessFunctionId" | "deliverableTypeId" | "fields" | "workProductId" | "documentIds"> & Partial<Pick<TaskCreate, "businessFunctionId" | "deliverableTypeId" | "fields" | "workProductId" | "documentIds">>;

/** The identifier is immutable; editing a task keeps its issued ID. */
export const TaskPatch = z
  .object({
    requiredSource: RequiredResearchSource.nullable().optional(),
    title: TaskTitle.optional(),
    description: TaskDescription.optional(),
    status: TaskStatus.optional(),
    priority: TaskPriority.optional(),
    assignee: Actor.nullable().optional(),
    parentTaskId: Id.nullable().optional(),
    returnMode: TaskReturnMode.optional(),
    dueDate: CalendarDate.nullable().optional(),
    businessFunctionId: Id.nullable().optional(),
    deliverableTypeId: Id.nullable().optional(),
    /** Replaces every field value. An agent's values merge over the values the task holds. The server checks the values against the type. */
    fields: TaskFields.optional(),
    /** Who outside the organization holds the work. Null ends the wait. */
    waitingOn: WaitingOn.nullable().optional(),
    /** How the work finished, in one sentence. A deliverable held for a person keeps it until it goes out. */
    resolution: Resolution.nullable().optional(),
    reviewOffer: ReviewOffer.optional(),
    /** PRD 4.4: when a scheduled task starts. Only a scheduled task takes it, and the time must not have passed. */
    startsAt: z.iso.datetime().optional(),
    /** Replaces the attached documents of the task. An empty list attaches none. */
    documentIds: AttachedDocumentIds.optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .meta({ id: "TaskPatch" });
export type TaskPatch = z.infer<typeof TaskPatch>;

/** Query-string form of an actor: `agent:<id>` or `user:<id>`. Ids are minted lowercase, so the pattern is case-sensitive and renders cleanly into the OpenAPI `pattern`. */
export const ActorParam = z
  .string()
  .regex(/^(agent|user):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "Use agent:<id> or user:<id>")
  .transform((value, ctx) => {
    const separator = value.indexOf(":");
    const parsed = Actor.safeParse({ kind: value.slice(0, separator), id: value.slice(separator + 1) });
    if (!parsed.success) {
      ctx.addIssue({ code: "custom", message: "Use agent:<id> or user:<id>" });
      return z.NEVER;
    }
    return parsed.data;
  });

/** Hono hands a repeated query key through as an array and a single one as a string; accept both. */
const StatusFilter = z.preprocess((value) => (typeof value === "string" ? [value] : value), z.array(TaskStatus).min(1));

/** Spec §6 task filters. No `.meta`: query objects become OpenAPI parameters, not a component. */
export const TaskListQuery = z.strictObject({
  status: StatusFilter.optional(),
  assignee: ActorParam.optional(),
  parentTaskId: Id.optional(),
  q: z.string().trim().min(1).max(200).optional(),
  /** Only tasks that carry a blocked reason. */
  blocked: z.coerce.boolean().optional(),
  /**
   * P6b W10: leave out the tasks a routine made.
   *
   * In a company that leans on routines most of the list is their output, and a list that cannot separate
   * work somebody asked for from work the clock asked for is unusable. The inverse — only routine output —
   * is `routineRunsOnly`, which is how somebody checks what the clock has been doing.
   */
  hideRoutineRuns: z.coerce.boolean().optional(),
  routineRunsOnly: z.coerce.boolean().optional(),
  /** Part 3: only the tasks of one function, or the tasks of the work products of one deliverable type. */
  businessFunctionId: Id.optional(),
  deliverableTypeId: Id.optional(),
  /** Only the tasks that belong to a business function. The team screens read every one of them. */
  inFunction: z.coerce.boolean().optional(),
  /** Filter by the current owning team before pagination. */
  teamId: Id.optional(),
  /** Include tasks owned by any team through their function, explicit team, or assigned agent. */
  teamWork: z.coerce.boolean().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** Opaque; returned as `nextCursor` by the previous page. */
  cursor: z.string().min(1).optional(),
});
export type TaskListQuery = z.infer<typeof TaskListQuery>;

export const TaskBoardQuery = TaskListQuery.pick({ limit: true, cursor: true }).extend({
  teamId: Id,
  /** Midnight in the reader's timezone, sent as an instant. */
  since: z.iso.datetime(),
});
export type TaskBoardQuery = z.infer<typeof TaskBoardQuery>;

export const TaskList = z.object({ items: z.array(TaskListItem), nextCursor: z.string().nullable() }).meta({ id: "TaskList" });
export type TaskList = z.infer<typeof TaskList>;

export const TaskRelationKind = z.enum(["blocks", "relates_to", "duplicates"]);
export type TaskRelationKind = z.infer<typeof TaskRelationKind>;

/** `blocks` reads "taskId blocks relatedTaskId"; `relates_to` and `duplicates` are stored once with taskId < relatedTaskId. */
export const TaskRelation = z
  .object({ id: Id, companyId: Id, taskId: Id, relatedTaskId: Id, kind: TaskRelationKind, createdAt: z.iso.datetime() })
  .meta({ id: "TaskRelation" });
export type TaskRelation = z.infer<typeof TaskRelation>;

export const TaskRelationCreate = z.object({ relatedTaskId: Id, kind: TaskRelationKind }).meta({ id: "TaskRelationCreate" });
export type TaskRelationCreate = z.infer<typeof TaskRelationCreate>;

/** The agent currently holding the task (P2 checkout); declared here because TaskDetail embeds it, re-exported from runtime.ts. */
export const TaskCheckout = z
  .object({ taskId: Id, agentId: Id, runId: Id.nullable(), checkedOutAt: z.iso.datetime(), forced: z.boolean() })
  .meta({ id: "TaskCheckout" });
export type TaskCheckout = z.infer<typeof TaskCheckout>;

/** Spec §6 task `get`: the task with its relations, parent, children summary, and (P2) its checkout. */
/**
 * One open task standing between this task and the work starting, with how far down the chain it sits.
 *
 * `depth` 1 is a task this one is blocked by directly; 2 is what that one is waiting on, and so on. The last
 * entry is the one actually being worked on, and it is the only one anybody can do anything about.
 */
export const BlockingStep = z
  .object({ id: Id, identifier: z.string(), title: z.string(), status: TaskStatus, depth: z.number().int().min(1), assignee: Actor.nullable(), blocked: z.boolean() })
  .meta({ id: "BlockingStep" });
export type BlockingStep = z.infer<typeof BlockingStep>;

/**
 * Who asked for a task, and through which agents.
 *
 * The server walks the creating run back to the task that run worked on, at most five steps. It stops at a person,
 * a routine or a catalog entry. `via` lists the agents in the order the work passed through them, nearest the
 * origin first. `run` on a person origin is the run that created this task. `run` on a routine origin is the routine run.
 */
const OriginVia = z.array(Actor);
export const TaskOrigin = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("person"), by: Actor, via: OriginVia, run: Id.nullable() }),
    z.object({ kind: z.literal("routine"), routine: z.object({ id: Id, name: z.string() }), run: Id, via: OriginVia }),
    z.object({ kind: z.literal("entry"), solution: z.object({ key: z.string(), name: z.string() }), via: OriginVia }),
  ])
  .meta({ id: "TaskOrigin" });
export type TaskOrigin = z.infer<typeof TaskOrigin>;

export const TaskDetail = z
  .object({
    results: z.array(z.object({id:Id,title:z.string()})).optional(),
    ...taskShape,
    ...taskReadShape,
    parent: TaskSummary.nullable(),
    children: z.array(TaskChild),
    relations: z.array(TaskRelation),
    /**
     * The whole chain this task waits on, nearest first, not only the first hop.
     *
     * A blocked task said "Blocked by SMFLOR-5" and stopped there. SMFLOR-5 was itself blocked, and so was the
     * one behind it, so the Boss had to open three pages to find the one task anybody was actually working on.
     * Empty when nothing open is in the way.
     */
    blockingChain: z.array(BlockingStep),
    checkout: z.lazy(() => TaskCheckout).nullable(),
    /**
     * The catalog entry that wrote this task, for a task the system created. The opener names it in place of an author.
     * Null for every task an agent or a person created.
     */
    fromSolution: z.object({ key: z.string(), name: z.string(), brief: z.string().optional() }).nullable(),
    /** Who asked for the task. Null when the walk reaches no person, routine or entry. */
    origin: TaskOrigin.nullable(),
    /** The agent run that created the task. Null for a task a person, a routine or an entry wrote. */
    createdByRunId: Id.nullable(),
    /** Part 4: the number this work moves, named. Null when it names none. */
    moves: z.object({ measureId: Id, key: z.string(), name: z.string() }).nullable(),
    /** The documents that the maker attached, in the order of the maker. */
    attachedDocuments: z.array(AttachedDocument),
    /**
     * Why the server opened this task for the team lead: a note of the person, or a rule that the person made, changed
     * or removed. Null for each other task. `reason-changes` gives what the team did for the reason.
     */
    reasonKind: ChangeReasonKind.nullable().default(null),
  })
  .meta({ id: "TaskDetail" });
export type TaskDetail = z.infer<typeof TaskDetail>;

const CommentBody = z.string().trim().min(1).max(50000);

export const TaskComment = z
  .object({
    id: Id,
    companyId: Id,
    taskId: Id,
    author: Actor.nullable(),
    body: CommentBody,
    sharedDocument: SharedMessageDocument.optional(),
    deliveredWork: z.array(z.object({ title: z.string(), workProductId: Id, revisionId: Id, mediaArtifactId: Id.nullable() })).optional(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    editedAt: z.iso.datetime().nullable(),
    /** P3: set when a low-trust agent wrote it — quarantined until the operator publishes it. Null for everything else. */
    sourceTrust: SourceTrust.nullable(),
  })
  .meta({ id: "TaskComment" });
export type TaskComment = z.infer<typeof TaskComment>;

/**
 * `clearsBlock` is for an agent that comments on a blocked task of another agent. Without it the comment wakes
 * nobody and the task stays blocked. A comment of a person wakes the agent of the task with or without it.
 */
export const AssignmentEffect = z.discriminatedUnion("effect", [
  z.object({ effect: z.literal("unchanged") }).strict(),
  z.object({ effect: z.literal("amend"), productIds: z.array(z.uuid()).min(1).max(100).optional() }).strict(),
]).describe("For an open assignment, say whether the instruction changes the work. Name affected product IDs only for a partial amendment. Leave unclear requests pending with a progress reply.");
export type AssignmentEffect = z.infer<typeof AssignmentEffect>;
export const AssignmentResponse = z.object({turnId: z.uuid(), assignmentEffect: AssignmentEffect});
export const PrivateReply = z.object({ assignmentEffect: AssignmentEffect.optional(), document: SharedMessageDocument.optional(), turnId: z.uuid(), deliveryKey: z.uuid(), intent: z.enum(["progress", "final"]) });
export const TaskCommentCreate = z.object({ assignmentResponse: AssignmentResponse.optional(), privateReply: PrivateReply.optional(), body: CommentBody, clearsBlock: z.boolean().optional() }).meta({ id: "TaskCommentCreate" });
export type TaskCommentCreate = z.infer<typeof TaskCommentCreate>;

export const TaskCommentPatch = z.object({ body: CommentBody }).strict().meta({ id: "TaskCommentPatch" });
export type TaskCommentPatch = z.infer<typeof TaskCommentPatch>;

export const TaskActivityKind = z.enum([
  "created",
  "status_changed",
  "assigned",
  "priority_changed",
  "relation_added",
  "relation_removed",
  "parent_changed",
  "project_changed",
  "assignment_direction",
  "commented",
  "run_started",
  "run_finished",
  "blocked",
  "unblocked",
  "checked_out",
  "released",
  "wake_refused",
  "comment_queued",
  "approval_requested",
  "approval_decided",
  "question_asked",
  "question_answered",
  "budget_incident",
  "supervisor_action",
  "promoted",
  // ---- P5a secrets and tool access ----
  // The Drizzle `task_activity_kind` enum gains both in migration 0008; the contract has to list them or
  // `toTaskActivity` cannot map a row it will be asked to read. First written by Task 9 and Task 5.
  "tool_call",
  "secret_proposal",
  // ---- P10a the Chief of Staff ----
  // Added by 0053; first written when the Boss or the Chief edits a key result on the OKR board.
  "key_result_edited",
  // ---- Part 3: the task holds what a case held. Added by 0021. ----
  "transitioned",
  "reopened",
]);
export type TaskActivityKind = z.infer<typeof TaskActivityKind>;

/** Append-only (spec §5). `data` carries before/after values, or the comment id, or the relation ends. */
export const TaskActivity = z
  .object({
    id: Id,
    companyId: Id,
    taskId: Id,
    actor: Actor.nullable(),
    kind: TaskActivityKind,
    data: z.record(z.string(), z.unknown()),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "TaskActivity" });
export type TaskActivity = z.infer<typeof TaskActivity>;

/**
 * Spec §5 thread view: comments, activity, and (P3) the interactions an agent asked about, merged by time, ascending;
 * `commented` rows are suppressed because the comment itself is shown.
 */
export const ThreadItem = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("comment"), comment: TaskComment }),
    z.object({ type: z.literal("activity"), activity: TaskActivity }),
    z.object({ type: z.literal("interaction"), interaction: TaskInteraction }),
  ])
  .meta({ id: "ThreadItem" });
export type ThreadItem = z.infer<typeof ThreadItem>;

/**
 * What happened to 1 comment of a person that the server sorted as a note. `leadTask` is the task that the note
 * opened for the team lead. It is null for a note that stayed on its task.
 */
export const SortedNote = z.object({ commentId: Id, leadTask: z.object({ id: Id, identifier: z.string(), status: TaskStatus }).nullable() }).meta({ id: "SortedNote" });
export type SortedNote = z.infer<typeof SortedNote>;

/** `notes` has 1 entry for each comment of the thread that is a sorted note. A comment with no entry is no note, or the server did not sort it yet. */
export const TaskThread = z.object({ items: z.array(ThreadItem), notes: z.array(SortedNote).default([]) }).meta({ id: "TaskThread" });
export type TaskThread = z.infer<typeof TaskThread>;
