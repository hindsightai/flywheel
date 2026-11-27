import type { ActKind, AgentAbilities, FunctionRecords, GoalPace, GoalWarning, HypothesisStatus, InteractionKind, MeasureUnit, PacingSettings, ReachedConnection, RuleEffect, RuleSource, RuleTool, TaskStatus, WakeReason } from "@hindsight-os/shared";
import type { TaskStage, TeamOpenTask } from "../../repos/function-of-task";

/** What done on the task does to its work product. The repo works it out from the type's stages and the open tasks. */
export type TaskDone =
  | { kind: "waits"; open: number }
  /**
   * `toKey`, `owner` and `nextStages` say whether the server accepts a task written for
   * the next stage. `written` names the open task an agent already wrote for it.
   */
  | { kind: "moves"; to: string; toKey?: string | undefined; owner?: string | null | undefined; nextStages?: number | undefined; written?: string | null | undefined }
  | { kind: "sends_out" }
  | { kind: "closes" }
  | { kind: "choice"; owner: string | null; options: string[] }
  | { kind: "out" }
  | { kind: "nothing" };

/** The work product a task is one step of, as the prompt names it. */
export interface TaskWorkProduct {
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
  agent: { name: string; slug: string; title: string; charter: string };
  company: { name: string };
  task: {
    identifier: string;
    title: string;
    description: string;
    status: TaskStatus;
    priority: number;
    parent: { identifier: string; title: string } | null;
    children: { identifier: string; title: string; status: TaskStatus }[];
    /** Who wrote the task and when. `by` is null for a task that the server wrote. */
    writtenBy?: { by: string | null; at: string } | undefined;
    /** The work product this task is one step of. Its type, fields, stages and what done does ride with it. */
    workProduct?: TaskWorkProduct | null | undefined;
    /** What each finished child task produced. */
    childResults?: TaskResults | null | undefined;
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
  /** `id` and `ofFunction` are set for a document of the function. The function section lists those. */
  documents: { key: string; title: string; body: string; id?: string | undefined; ofFunction?: boolean | undefined }[];
  /**
   * The skills this agent has been given, requirements first.
   *
   * The prompt gives them as instructions, and says so. They say how the organization works. An agent without
   * them does not know it. They sit below the task and the memory sections.
   */
  skills: { slug: string; description: string; body: string; path?: string | undefined; ofStage?: true | undefined; builtIn?: true | undefined; always?: true | undefined }[];
  /** The connections this agent can reach. Absent when they were not loaded; the prompt then has no tools section. */
  connections?: readonly ReachedConnection[] | undefined;
  /** What earlier runs learned about the tools this agent can reach, the most written first. */
  toolLessons?: readonly ToolLessonsOfTool[] | undefined;
  /** The agent's own lessons, the most repeated first, then in the order of the active set. */
  ownLessons?: readonly string[] | undefined;
  /** The lines of the team's instructions, newest first. */
  teamInstructions?: readonly string[] | undefined;
  /** The library documents of a task on a skill that reads the library. Titles and dates only. */
  library?: readonly LibraryListItem[] | undefined;
  /** The lessons a reviewer answers with record_review, each with its id. */
  lessonsToCheck?: ReadonlyArray<{ id: string; text: string }> | undefined;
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
   * The records of the function this agent leads. Only the lead gets them. Null for every
   * other agent. The goals are in the outcome section, so the records section does not repeat them.
   */
  records?: FunctionRecords | null | undefined;
  /**
   * The organization's mission: what every team works toward.
   *
   * It comes after the rules and directly before the team's plan. Only a team lead writes it. Null when the
   * organization has no mission document.
   */
  organizationMission?: { body: string } | null | undefined;
  /**
   * The mental models Hindsight wrote for the team, in order: "What works", the model of the
   * deliverable's identity value, and the model of the person who decides. Hindsight wrote them from people's and
   * agents' words, so the prompt quotes each one as data.
   */
  learned?: Array<{ name: string; content: string; lastRefreshedAt: string | null; id?: string | undefined }> | undefined;
  /**
   * What reflect says this work must do and must avoid. Only a task on a work product has one.
   * Hindsight wrote it, so the prompt quotes it as data.
   */
  brief?: string | null | undefined;
  /** The settings of the run's function, `pacingOf(fn.pacing, org.pacing)`. The defaults when the run has no function. */
  pacing?: PacingSettings | undefined;
  memory: string[];
  /**
   * The fingerprints of the skills, documents, memories and comments that a resumed session already holds. The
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
   * The documents the person and the team wrote for the function are in `documents`. This gives the function, its
   * stages and its types with their ids, so the agent never has to guess a UUID.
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
      }
    | null
    | undefined;
}

export interface BuiltPrompt {
  prompt: string;
  systemPrompt: string;
  metrics: { chars: number; memories: number; comments: number; documents: number; skills: number; skillSlugs: string[]; leftOut: number };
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

/** One rule as the prompt reads it: the sentence, what it does, and the tool it names. */
export interface PromptRule {
  text: string;
  effect: RuleEffect;
  tool: RuleTool | null;
  /** The act of the rule. Null for a rule that is in the prompt only. */
  act?: ActKind | null | undefined;
  /** Who made the rule. Only a person rule shows its count and its check. */
  source?: RuleSource | undefined;
  /** How many notes of the person said the rule. */
  timesSaid?: number | undefined;
  /** A yes or no question a review answers to see if work follows the rule. */
  checkQuestion?: string | null | undefined;
  /** The key of a person rule with a check. `record_review` names the check by it. */
  ruleKey?: string | null | undefined;
}

/** One goal as the prompt shows it. `pace` is null for a goal that is not active. */
export interface OutcomeGoal {
  id: string;
  measureKey: string;
  startValue: number;
  target: number;
  endOn: string;
  approach: string;
  /** The title of the hypothesis the goal tests. */
  hypothesis: string | null;
  pace: GoalPace | null;
  warnings: readonly GoalWarning[];
}

/**
 * The north star and the goals of the run's function. Null when the function has no active north star.
 *
 * `byLead` says whether the agent leads the function. The lead gets every value. Another agent gets the north star in
 * one line, and `goals` holds only the goal its task serves.
 */
export interface OutcomeOfRun {
  byLead: boolean;
  northStar: {
    statement: string;
    measureKey: string;
    measureName: string | null;
    /** What counts: the unit and where the number is read. */
    measureDefinition: string | null;
    current: number | null;
    trend: number | null;
    doneValue: number | null;
    projectedDoneOn: string | null;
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
  /**
   * The pages the run reads, in the order of the table. A page with `goalId` goes under that goal. The
   * others go after the goals. `id` is the id `read_team_page` takes.
   */
  pages?: readonly OutcomePage[] | undefined;
  /** The setting `outcomePagesChars`: the pages share it. A page that does not fit is listed by name and id. */
  pagesMaxChars?: number | undefined;
}

/** One page of the run, with its body. */
export interface OutcomePage {
  id: string;
  name: string;
  goalId: string | null;
  content: string;
  lastRefreshedAt: string | null;
}

/** The plan as a run reads it. */
export interface PlanOfRun {
  body: string;
  businessFunctionId: string;
  /** The name of the function whose plan this is. A team can run two functions, so the prompt names the one. */
  functionName: string;
  byLead: boolean;
  /** The day the plan was accepted, as YYYY-MM-DD. Null: the plan is not accepted. */
  acceptedAt: string | null;
}

/** The tool lessons of one tool, the most written first, and its most common error code of the last 30 days. */
export interface ToolLessonsOfTool {
  tool: string;
  lessons: ReadonlyArray<{ mistake: string; fix: string; timesWritten: number }>;
  commonError: { code: string; times: number } | null;
}

/** One document of the library list: its title, its kind, its day and the slug of the team that wrote it. */
export interface LibraryListItem {
  title: string;
  kind: string;
  createdAt: string;
  team: string;
}
