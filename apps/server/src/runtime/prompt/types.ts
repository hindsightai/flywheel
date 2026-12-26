import type { RunPolicy } from "../execution-policy";
import type { ActKind, AgentAbilities, GoalReading, GoalWarning, HypothesisStatus, InteractionKind, MeasureUnit, ReachedConnection, RuleEffect, RuleSource, RuleTool, TaskStatus, WakeReason } from "@hindsightai/shared";
import type { TaskStage, TeamOpenTask } from "../../repos/function-of-task";
import type { StageInFull } from "../../repos/stage-definitions";

/** What done on the task does to its work product. The repo works it out from the type's stages and the open tasks. */
export type TaskDone =
  | { kind: "waits"; open: number }
  /**
   * `toKey`, `owner` and `nextStages` say whether the server accepts a task written for
   * the next stage. `written` gives the open task that an agent wrote for it. `stage` is the next stage in full, while
   * the agent must write its task.
   */
  | { kind: "moves"; to: string; toKey?: string | undefined; owner?: string | null | undefined; nextStages?: number | undefined; written?: string | null | undefined; stage?: StageInFull | null | undefined }
  | { kind: "sends_out" }
  | { kind: "closes" }
  /** `stages` holds each stage that the owner can choose, in full. */
  | { kind: "choice"; owner: string | null; options: string[]; stages?: StageInFull[] | undefined }
  | { kind: "out" }
  | { kind: "nothing" };

/** The work product a task is one step of, as the prompt names it. */
export interface TaskWorkProduct {
  ownerHandoff?: boolean;
  ownerDecisions?: { id: string; threadId: string; scope: string; approved: string }[];
  definitionVersion?:number;
  definitionReason?:string;
  id: string;
  title: string;
  typeId: string;
  label: string;
  /** True for a type that goes out. A tracked type that goes nowhere is false. */
  sendsOut: boolean;
  fields: Record<string, unknown>;
  /** The stage it is in now. */
  stage: string | null;
  /** The stage this task was opened for. Null for a task with no stage. */
  taskStage: TaskStage | null;
  stages: Array<{ name: string; owner: string | null }>;
  done: TaskDone;
  resolution: string | null;
  /** The deliverable document: its current version, the note of that version, who wrote it and the day. Null before the first write. */
  deliverable?: { version: number; note: string | null; writer: string | null; writtenOn: string } | null | undefined;
  /** The version that the person approved for the send-out, and the day. Null when no person approved one. */
  approved?: { version: number; on: string } | null | undefined;
  /** Each move and each send-back that has a note, oldest first. */
  moves?: WorkProductMoveNote[] | undefined;
  /** The id of the skill of each next stage that `done` gives in full, by the key of the stage. */
  nextStageSkills?: Array<{ stageKey: string; skillId: string }> | undefined;
}

/** 1 move of a work product that has a note: who moved it, the day, both stages and the note. */
export interface WorkProductMoveNote {
  kind: "sent_back" | "moved";
  on: string;
  by: string | null;
  from: string;
  to: string;
  note: string;
}

/**
 * What one finished task produced, as the prompt names it.
 *
 * Our agents read another task 155 times and its documents 172 times in one run of a team, because the prompt said
 * nothing about what the other tasks produced.
 */
export interface TaskResult {
  id?: string;
  identifier: string;
  title: string;
  /** The task's resolution, else its latest comment. Null when it has neither. */
  summary: string | null;
  documents: { id: string; key: string; title: string }[];
}

/** The finished tasks the executor read, at most `RESULTS_MAX_TASKS`, and how many finished tasks there are in all. */
export interface TaskResults {
  shown: TaskResult[];
  total: number;
}

export interface PromptInput {
  execution?: RunPolicy;
  assignmentConversation?: boolean;
  assignmentComments?: string[];
  privateTurns?: { id: string; body: string; requireAcceptance?: boolean }[];
  agent: { name: string; slug: string; title: string; charter: string };
  company: { name: string };
  task: {
    identifier: string;
    title: string;
    description: string;
    status: TaskStatus;
    priority: number;
    parent: { identifier: string; title: string } | null;
    children: { identifier: string; title: string; status: TaskStatus; returnMode?: "parent" | "record" }[];
    /** Who wrote the task and when. `by` is null for a task that the server wrote. */
    writtenBy?: { by: string | null; at: string } | undefined;
    /** The work product this task is one step of. Its type, fields, stages and what done does ride with it. */
    workProduct?: TaskWorkProduct | null | undefined;
    /** What each finished child task produced. */
    childResults?: TaskResults | null | undefined;
    /** Existing reviews that asked this task's author for a revision. */
    revisionReviews?: string[];
    /** What each finished task that blocks this task produced. These are the task's inputs. */
    inputResults?: TaskResults | null | undefined;
  } | null;
  wakeReason: WakeReason;
  /**
   * Who asked for this run and when, from the wake row. `by` is the name of the agent or the person. Null: the server
   * asked, or the row gives nobody. A merged wake keeps the values of its first wake.
   */
  wake?: { at: string; by: string | null } | undefined;
  wakeComments: { author: string; body: string; createdAt: string }[];
  thread: { author: string; body: string; createdAt: string }[];
  answers: AnsweredInteraction[];
  /** Each answered request for an account that a run of this task made. Absent when the run has no task. */
  accountAnswers?: readonly AnsweredAccount[] | undefined;
  /** Each question on this task that the boss has not answered yet. Absent when the run has no task. */
  openQuestions?: readonly OpenQuestion[] | undefined;
  /** The documents that print in full, in this order: the function's document of the person's answers, and each document of the task. */
  documents: PromptDocument[];
  /** Each document of the run's function except the plan. The function section gives each one 1 line, with no body. */
  functionDocuments?: readonly FunctionDocumentLine[] | undefined;
  methodChanges?: readonly string[];
  /** Each attached document that is no document of the run's function. The documents section gives each one 1 line, with no body. */
  attachedDocuments?: readonly FunctionDocumentLine[] | undefined;
  /**
   * The skills this agent has been given, requirements first.
   *
   * The prompt gives them as instructions, and says so. They say how the organization works. An agent without
   * them does not know it. They sit below the task and the outcome.
   */
  skills: { slug: string; description: string; body: string; path?: string | undefined; ofStage?: true | undefined; nextStageSkillId?: string | undefined; builtIn?: true | undefined; always?: true | undefined }[];
  /** The connections this agent can reach. Absent when they were not loaded; the prompt then has no tools section. */
  connections?: readonly ReachedConnection[] | undefined;
  /**
   * The active rules that bind this agent: its function's rules and the rules for every team.
   *
   * The prompt gives each rule as an instruction. A person wrote each one, so the prompt keeps each on one line.
   * An older allow rule lets no call through, so the prompt gives it as a plain rule. The tool's permission decides.
   */
  rules?: readonly PromptRule[] | undefined;
  /**
   * The function's plan. What the team is trying to achieve, the measures, a process per measure, the
   * team, what is not known and what good looks like.
   *
   * The team's own text, so the prompt does not quote it as data. It comes after the rules. Only the team lead
   * writes it, so `byLead` says whether this agent is the lead. `acceptedAt` gives the day the plan was accepted.
   */
  plan?: PlanOfRun | null | undefined;
  /** The north star and the goals of the run's function. Null when the function has no north star. */
  outcome?: OutcomeOfRun | null | undefined;
  /**
   * The fingerprints of the skills, documents and comments that a resumed session already holds. The
   * prompt leaves those out. Absent for a fresh session, which gets everything.
   *
   * One task woke its agent four times in one session, and each wake sent the same 34 skills and memories again.
   * The last run read 640,000 cached tokens on each turn.
   */
  held?: readonly string[] | undefined;
  publicUrl: string | null;
  /** `mcp`: the harness loads the tool server; `http`: tell the agent the REST routes instead. */
  tools: "mcp" | "http";
  /**
   * The one directory in the company that every task can read and write, where work product crosses.
   *
   * A task's own directory is scratch and nobody else sees it. An agent built a PDF on one task and could not
   * read it on the next, and asked the Boss to place the file by hand.
   */
  sharedDir?: string | null | undefined;
  /**
   * What this agent's harness can actually do, so it does not spend a run finding out.
   *
   * An agent on Claude is handed its tool server and, when the switch is on, the two web tools. There is no
   * shell in that list. One spent a whole run working out it could not download a file: "The runner refuses
   * curl, python3, node, shasum, and openssl", and then stopped. Two companies hit it the same way.
   */
  abilities?: AgentAbilities | undefined;
  /**
   * The payload of the wake, read with care. A `supervision` wake carries `stalls` and `agents`: the tasks and the agents that the
   * page to a lead lists.
   */
  wakePayload?: Record<string, unknown> | undefined;
  /**
   * The open runtime faults of the lead's team. A lead read a teammate's raw error and asked the
   * person for another setup. It reads the fault and its fix here. Only a lead's run has them.
   */
  teamRuntimeFaults?: TeamRuntimeFault[] | undefined;
  /** A run with no task: the open tasks of the agent's team, and whether it leads the team. */
  teamWork?: { leads: boolean; tasks: TeamOpenTask[] } | null | undefined;
  /** The connection slots of the run's function that no reached tool fills. `fallback` is what the team does until then. It is empty for a required slot. */
  emptySlots?: ReadonlyArray<{ label: string; kind: string; fallback: string }> | undefined;
  /**
   * The function this run works for, when it works for one.
   *
   * The documents the person and the team wrote for the function are in `functionDocuments`. This gives the function,
   * its stages and its types with their ids, so the agent never has to guess a UUID.
   */
  businessFunction?:
    | {
        name: string;
        functionId?: string;
        pipelineId: string | null;
        deliverables?: Array<{ id: string; key?: string | undefined; label: string; sendsOut?: boolean | undefined; identityField?: string | null | undefined; fields: Array<{ name: string; required: boolean }> }>;
        /** The function's count reports, as the server counted them for this run. */
        counts?: Array<{ name: string; value: number; unit: MeasureUnit }> | undefined;
        /** The cap of the commitment. Null or absent when the function has none. */
        wipCap?: number | null | undefined;
        /** How many finished work products wait to go out now. */
        waitingToGoOut?: number | undefined;
        /** The measures of the function that an agent reads, each with its key and the page of its number. */
        measures?: Array<{ key: string; name: string; origin: string | null }> | undefined;
        /** The function's stages in order, each with its key and its owner's name. */
        stages?: Array<{ key?: string | undefined; name: string; owner: string | null }> | undefined;
        /** The folder of the function's own work, inside the shared directory. Absent when the run has none. */
        folder?: string | null | undefined;
        /** The other functions of the organization from the same catalog entry, each with its folder. */
        sameEntry?: Array<{ name: string; functionId: string; folder: string }> | undefined;
      }
    | null
    | undefined;
}

/** 1 document that prints in full. `source` says why it prints: it holds the person's answers, or it belongs to the task. */
export interface PromptDocument {
  key: string;
  title: string;
  body: string;
  source: "answers" | "task";
}

/** 1 document as the prompt lists it: its size, the day of its last change and the note of that change. */
export interface FunctionDocumentLine {
  id: string;
  key: string;
  title: string;
  /** What belongs in the document, from the entry that made it. Null or absent: it says nothing. */
  purpose?: string | null | undefined;
  /** The characters of the current version. */
  chars: number;
  /** The day of the current version, as YYYY-MM-DD. */
  changedOn: string;
  /** The note of the current version. Null when it has none, or when the agent may not read it. */
  note: string | null;
  /**
   * Set for an attached document. `by` is the name of the agent or the person that attached it. It is null when the
   * routine of the task did. `hidden`: the agent may not read its body.
   */
  attached?: { by: string | null; hidden: boolean } | undefined;
}

export interface BuiltPrompt {
  prompt: string;
  systemPrompt: string;
  metrics: {
    chars: number;
    /** The characters of each `## ` section of the prompt, by its heading. The title lines are in no entry. */
    sections: Record<string, number>;
    comments: number;
    documents: number;
    skills: number;
    skillSlugs: string[];
    leftOut: number;
  };
  /** The fingerprints the session holds after this prompt: what it held before, and everything this prompt sends. */
  held: string[];
}

/** One open runtime fault of the lead's team, as the prompt shows it. */
export interface TeamRuntimeFault {
  agent: string;
  task: string | null;
  error: string;
  /** The setting that clears it, as the person reads it on the agent's page. Null when no fix is known. */
  fix: { setting: string; value: string } | null;
}

/** One interaction the operator has resolved, as the prompt renders it: what the agent asked, and what the person did with it. */
export interface AnsweredInteraction {
  kind: InteractionKind;
  /** `pending` and `withdrawn` rows never get here: the first has no answer yet and the second is the agent's own retraction. */
  status: "answered" | "accepted" | "rejected";
  title: string;
  /** The row's `payload` and `result` verbatim — `Record<string, unknown>` on the wire, so every read below is defensive. */
  payload: Record<string, unknown>;
  result: Record<string, unknown>;
  answeredBy: string;
  answeredAt: string;
}

/** One answered request for an account that a run of the task made with request_access. */
export interface AnsweredAccount {
  account: string;
  status: "connected" | "declined" | "answered";
  /** The name of the person who answered. Null when the server answered: a saved login signed in for the account. */
  answeredBy: string | null;
  answeredAt: string;
  /** The name of the connection that answered. Null for a no, and for a connection that is gone. */
  connection: string | null;
  /** The saved login of that connection that signs in for the account. Null when the connection is no browser. */
  savedLogin: { name: string; sites: readonly string[] } | null;
  /** What the agent said the browser showed when it asked. Null for a request that said nothing seen. */
  verifiedResource?: { resourceId: string; name: string; identityId?: string; accountId?: string };
  seenInBrowser: string | null;
}

/** One ask of an agent on the task that still waits for the boss: 1 or 2 questions under one title. */
export interface OpenQuestion {
  /** The request's id, which withdraw_question takes. */
  id: string;
  title: string;
  /** The name of the agent that asked, or null when the agent of this run asked. */
  askedBy: string | null;
  askedAt: string;
  /** True when the task waits for the answer. */
  stopsTheTask: boolean;
  questions: { prompt: string; options: string[] }[];
}

/** One rule as the prompt reads it: the sentence, what it does, and the tool it names. */
export interface PromptRule {
  text: string;
  effect: RuleEffect;
  tool: RuleTool | null;
  /** The act of the rule. Null for a rule that is in the prompt only. */
  act?: ActKind | null | undefined;
  /** Who made the rule. Only a person rule shows its check. */
  source?: RuleSource | undefined;
  /** A yes or no question a review answers to see if work follows the rule. */
  checkQuestion?: string | null | undefined;
  /** The key of a person rule with a check. `record_review` names the check by it. */
  ruleKey?: string | null | undefined;
}

/** One goal as the prompt shows it. `current` and `latestReading` are null for a goal that is not active. */
export interface OutcomeGoal {
  id: string;
  measureKey: string;
  startValue: number;
  target: number;
  endOn: string;
  approach: string;
  /** The title of the hypothesis the goal tests. */
  hypothesis: string | null;
  /** The value of the measure now, from settled readings. */
  current: number | null;
  /** The newest reading of the measure, settled or not. */
  latestReading: GoalReading | null;
  warnings: readonly GoalWarning[];
}

/**
 * The north star and the goals of the run's function. Null when the function has no active north star.
 *
 * `byLead` says whether the agent leads the function. The lead gets every value. Another agent gets the north star
 * with the value of each measure in one line, and `goals` holds only the goal its task serves.
 */
export interface OutcomeOfRun {
  byLead: boolean;
  northStar: {
    statement: string;
    /** The fuller text. The lead wrote it and the boss confirmed it, or the boss wrote it. */
    body: string | null;
    /** The measures in order. */
    measures: ReadonlyArray<{
      key: string;
      name: string | null;
      /** What counts: the unit and where the number is read. */
      definition: string | null;
      current: number | null;
      trend: number | null;
    }>;
  };
  goals: readonly OutcomeGoal[];
  planAheadDays: number;
  /** The scheduled work of the next `planAheadDays`, by day. Result checks are in `resultChecks`. */
  schedule: ReadonlyArray<{ day: string; title: string; assignee: string | null; goalId: string | null }>;
  /** The result checks due: open now, or scheduled in the next `planAheadDays`. `day` is null for one that is open now. */
  resultChecks: ReadonlyArray<{ day: string | null; title: string; assignee: string | null }>;
  hypotheses: ReadonlyArray<{ title: string; status: HypothesisStatus }>;
  /** The most characters the section takes: the setting `outcomePromptChars`. A list that does not fit is cut. */
  maxChars: number;
}

/** The plan as a run reads it. */
export interface PlanOfRun {
  optionalPlanning?: boolean;
  body: string;
  businessFunctionId: string;
  /** The name of the function whose plan this is. A team can run two functions, so the prompt names the one. */
  functionName: string;
  byLead: boolean;
  /** The day the plan was accepted, as YYYY-MM-DD. Null: the plan is not accepted. */
  acceptedAt: string | null;
}
