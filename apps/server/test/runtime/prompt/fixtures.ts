import { WakeReason } from "@hindsight-os/shared";
import type { StageInFull } from "../../../src/repos/stage-definitions";
import { buildRunPrompt, type PromptInput, type TaskWorkProduct } from "../../../src/runtime/prompt";

/** A stage in full, with a description, a skill and 1 rule. `more` replaces a part. */
const stageInFull = (key: string, name: string, owner: string, more: Partial<StageInFull> = {}): StageInFull => ({
  key,
  name,
  position: 0,
  isLast: false,
  owner: { id: `agent-${key}`, name: owner },
  description: `The ${key} of the page, as the team wants it.`,
  skill: { slug: `doing-the-${key}`, name: `Doing the ${key}`, description: `Open this when you do the ${key} of a page.`, version: 2 },
  nextStageKeys: [],
  goesBackTo: null,
  rules: [{ text: `Each ${key} gives its sources.`, roleKey: null, checkQuestion: `Does the ${key} give each source?` }],
  ...more,
});

/** The work product of `stageTaskRun`: a stage task in the middle of its stages. */
const workProduct: TaskWorkProduct = {
  id: "wp-1",
  title: "Vector database pricing",
  typeId: "type-1",
  label: "Article",
  sendsOut: true,
  fields: { "search-term": "vector database pricing", "page-kind": "comparison" },
  stage: "Draft",
  taskStage: { key: "draft", name: "Draft", owner: "Writer", description: "The page is written against the brief.", skill: null },
  stages: [
    { name: "Brief", owner: "Researcher" },
    { name: "Draft", owner: "Writer" },
    { name: "Review", owner: "Reviewer" },
    { name: "Published", owner: "Editor" },
  ],
  done: { kind: "moves", to: "Review", toKey: "review", owner: "Reviewer", nextStages: 1, written: null },
  resolution: null,
  deliverable: { version: 2, note: "Outline", writer: "Wren", writtenOn: "2026-11-25" },
};

const stageTaskRun: PromptInput = {
  agent: { name: "Wren", slug: "wren", title: "Writer", charter: "# Charter\nBe brief." },
  company: { name: "Acme" },
  task: {
    identifier: "ACME-7",
    title: "Write the page",
    description: "Work from version 2, the outline.",
    status: "in_progress",
    priority: 2,
    writtenBy: { by: "Ada", at: "2026-11-26T09:00:00.000Z" },
    parent: { identifier: "ACME-1", title: "Launch" },
    children: [{ identifier: "ACME-8", title: "Check the prices", status: "done" }],
    workProduct,
    childResults: { shown: [{ identifier: "ACME-8", title: "Check the prices", summary: "3 prices checked.", documents: [{ id: "doc-9", key: "prices", title: "Prices" }] }], total: 1 },
    inputResults: null,
  },
  wakeReason: "assigned",
  wake: { at: "2026-11-26T10:00:00.000Z", by: "Ada" },
  wakeComments: [{ author: "Operator", body: "Shorter please", createdAt: "2026-11-26T10:00:00.000Z" }],
  thread: [{ author: "Wren", body: "Draft is up", createdAt: "2026-11-26T09:00:00.000Z" }],
  answers: [],
  documents: [{ key: "answers", title: "What the boss told the team", body: "# What the boss told the team\nPlain words.", source: "answers" }],
  functionDocuments: [
    { id: "doc-1", key: "style-guide", title: "Style guide", chars: 12000, changedOn: "2026-11-20", note: "Added the rule on headings." },
    { id: "doc-2", key: "answers", title: "What the boss told the team", chars: 44, changedOn: "2026-11-18", note: null },
  ],
  skills: [
    { slug: "starting-and-ending-a-task", description: "Open this when you start work on a task.", body: "# Starting and ending a task\nRead the task first.", path: "/run/skills/starting-and-ending-a-task/SKILL.md" },
    { slug: "writing-for-a-reader", description: "Open this when you write a message, a comment, a document or a summary.", body: "# Writing for a reader\n\nKeep each sentence under 20 words.", path: "/run/skills/writing-for-a-reader/SKILL.md", builtIn: true, always: true },
  ],
  rules: [{ text: "Hold every article for my approval before it goes out.", effect: "hold", tool: null }],
  plan: { body: "# Plan\n\n## The measure\n\nClicks from search.", businessFunctionId: "fn-1", functionName: "SEO", byLead: false, acceptedAt: "2026-11-20" },
  publicUrl: "http://localhost:3200/c/acme/tasks/ACME-7",
  tools: "mcp",
  sharedDir: "/shared",
  abilities: { runsCommands: true, readsWeb: true, fetchesFiles: true },
  connections: [],
  businessFunction: {
    name: "SEO",
    functionId: "fn-1",
    pipelineId: "pipe-1",
    folder: "/shared/seo",
    deliverables: [{ id: "type-1", key: "article", label: "Article", sendsOut: true, identityField: "search-term", fields: [{ name: "search-term", required: true }] }],
    counts: [{ name: "Articles published", value: 3, unit: "count" }],
    stages: [
      { key: "brief", name: "Brief", owner: "Researcher" },
      { key: "draft", name: "Draft", owner: "Writer" },
      { key: "review", name: "Review", owner: "Reviewer" },
      { key: "published", name: "Published", owner: "Editor" },
    ],
  },
};

const with_ = (change: Partial<PromptInput>): PromptInput => ({ ...stageTaskRun, ...change });
/** The stage of a task, from the name of a stage of `workProduct`. */
const taskStageOf = (stage: string): TaskWorkProduct["taskStage"] => ({ key: stage.toLowerCase(), name: stage, owner: workProduct.stages.find((one) => one.name === stage)?.owner ?? null, description: "", skill: null });
const stageTask = (done: TaskWorkProduct["done"], stage: string): PromptInput => with_({ task: { ...stageTaskRun.task!, workProduct: { ...workProduct, stage, taskStage: taskStageOf(stage), done } } });

/** Each kind of run, by the name of its stored file. */
export const kinds: Record<string, PromptInput> = {
  "stage-task-first": stageTask({ kind: "moves", to: "Draft", toKey: "draft", owner: "Writer", nextStages: 1, written: null, stage: stageInFull("draft", "Draft", "Writer", { description: "", skill: null, rules: [] }) }, "Brief"),
  "stage-task-middle": stageTaskRun,
  "stage-task-middle-next-stage-in-full": with_({ task: { ...stageTaskRun.task!, workProduct: { ...workProduct, done: { kind: "moves", to: "Review", toKey: "review", owner: "Reviewer", nextStages: 1, written: null, stage: stageInFull("review", "Review", "Reviewer") } } } }),
  "stage-task-middle-next-written": stageTask({ kind: "moves", to: "Review", toKey: "review", owner: "Reviewer", nextStages: 1, written: "ACME-12", stage: null }, "Draft"),
  "stage-task-before-last": stageTask({ kind: "sends_out" }, "Review"),
  "stage-task-last": stageTask({ kind: "closes" }, "Published"),
  "stage-task-choice": stageTask({ kind: "choice", owner: "Editor", options: ["Draft", "Dropped"], stages: [stageInFull("draft", "Draft", "Writer"), stageInFull("dropped", "Dropped", "Editor", { owner: null, description: "Nobody works on the page.", skill: null, rules: [] })] }, "Brief"),
  "stage-task-other-task-open": stageTask({ kind: "waits", open: 1 }, "Draft"),
  "stage-task-sent-back-after-an-approval": with_({
    task: {
      ...stageTaskRun.task!,
      workProduct: {
        ...workProduct,
        deliverable: { version: 3, note: "Prices fixed", writer: "Wren", writtenOn: "2026-11-26" },
        approved: { version: 2, on: "2026-11-25" },
        moves: [
          { kind: "moved", on: "2026-11-25", by: "Ada", from: "Draft", to: "Review", note: "Check the prices first." },
          { kind: "sent_back", on: "2026-11-26", by: "Reviewer", from: "Review", to: "Draft", note: "2 prices are wrong.\nThe table is old." },
        ],
      },
    },
  }),
  "stage-task-with-a-skill": with_({
    task: { ...stageTaskRun.task!, workProduct: { ...workProduct, taskStage: { ...workProduct.taskStage!, skill: "drafting-a-search-page" } } },
    skills: [...stageTaskRun.skills, { slug: "drafting-a-search-page", description: "Open this when you draft a page.", body: "# Drafting\nThe method.", path: "/run/skills/drafting-a-search-page/SKILL.md", ofStage: true }],
  }),
  "a-skill-that-always-prints": with_({ skills: [...stageTaskRun.skills, { slug: "the-house-rules", description: "Open this when you write.", body: "# The house rules\n\n## The sentence\n\nUse short sentences.", path: "/run/skills/the-house-rules/SKILL.md", always: true }] }),
  "task-with-no-work-product": with_({ task: { ...stageTaskRun.task!, workProduct: null } }),
  "lead-with-plan-not-accepted": with_({ plan: { ...stageTaskRun.plan!, byLead: true, acceptedAt: null } }),
  "lead-with-plan-accepted": with_({ plan: { ...stageTaskRun.plan!, byLead: true, acceptedAt: "2026-11-20" } }),
  "no-task-lead": with_({ task: null, wakeReason: "timer", wakeComments: [], teamWork: { leads: true, tasks: [{ identifier: "ACME-9", title: "Fix the link", status: "blocked", assignee: "Wren", blockedReasonCode: "agent_blocked", blockedReasonParams: { detail: "I need the login." } }] } }),
  "no-task-member": with_({ task: null, wakeReason: "timer", wakeComments: [], teamWork: { leads: false, tasks: [] } }),
  "supervision": with_({ wakeReason: "supervision", wake: { at: "2026-11-26T10:00:00.000Z", by: "Wren" }, wakePayload: { stalls: [{ taskIdentifier: "ACME-9", cause: "agent_blocked", agent: "Wren", detail: "I need the login." }], agents: [] } }),
  "supervision-of-a-team": with_({ wakeReason: "supervision", wake: { at: "2026-11-26T10:00:00.000Z", by: null }, wakePayload: { stalls: [{ taskIdentifier: "ACME-9", cause: "awaiting_reply", stoppedForMinutes: 40 }], agents: [{ agent: "Pax", cause: "agent_error" }] } }),
  "person-sent-it-back": with_({ wakePayload: { sentBack: { identifier: "ACME-7", note: "Add the source." } } }),
  "person-asked-for-a-change": with_({ wakePayload: { sentBack: { identifier: "ACME-7", again: "request_review", note: "Add the source." } } }),
  "choice-wake": with_({ wakePayload: { workProductChoice: { title: "Vector database pricing", workProductId: "wp-1", stage: "Brief", identifier: "ACME-6", options: [{ name: "Draft" }, { name: "Dropped" }] } } }),
  "filed-task-closed": with_({ wakePayload: { filedTask: { identifier: "ACME-8", title: "Check the prices", status: "done" } } }),
  "carry-on": with_({ wakeReason: "continuation", wakePayload: { carryOn: true } }),
  "answered-approval": with_({ wakeReason: "approval_approved", answers: [{ kind: "approve", status: "accepted", title: "Send out the article", payload: { title: "Send out the article" }, result: { effectState: "done" }, answeredBy: "Chris", answeredAt: "2026-11-26T11:00:00.000Z" }] }),
  // 1 fixture for each kind of answer, and for each end of an approval.
  "answered-approval-refused": with_({ wakeReason: "question_answered", answers: [{ kind: "approve", status: "rejected", title: "Send out the article", payload: { title: "Send out the article" }, result: { reason: "The price is wrong." }, answeredBy: "Operator", answeredAt: "2026-11-26T11:00:00.000Z" }] }),
  "answered-approval-act-failed": with_({ wakeReason: "approval_approved", answers: [{ kind: "approve", status: "accepted", title: "Send out the article", payload: { title: "Send out the article" }, result: { effectState: "failed", effectError: "The task is closed.", note: "Go." }, answeredBy: "Operator", answeredAt: "2026-11-26T11:00:00.000Z" }] }),
  "answered-questions": with_({ wakeReason: "question_answered", answers: [{ kind: "questions", status: "answered", title: "The tone", payload: { questions: [{ id: "q1", prompt: "Which tone?", options: [{ id: "a", label: "Plain" }, { id: "b", label: "Warm" }] }, { id: "q2", prompt: "Which length?", options: [] }] }, result: { answers: [{ questionId: "q1", optionIds: ["a"] }, { questionId: "q2", optionIds: [], otherText: "Under 800 words." }] }, answeredBy: "Operator", answeredAt: "2026-11-26T11:00:00.000Z" }] }),
  "open-questions": with_({
    openQuestions: [
      { id: "int-7", title: "The tone", askedBy: null, askedAt: "2026-11-26T09:30:00.000Z", stopsTheTask: false, questions: [{ prompt: "Which tone?", options: ["Plain", "Formal"] }] },
      { id: "int-8", title: "The price", askedBy: "Wren", askedAt: "2026-11-26T09:40:00.000Z", stopsTheTask: true, questions: [{ prompt: "Which price do we give?", options: [] }] },
    ],
  }),
  "answered-after-the-task-was-done": with_({
    wakeReason: "question_answered",
    wakePayload: { interactionId: "int-1", answeredAfterDone: true },
    task: { ...stageTaskRun.task!, status: "done" },
    answers: [{ kind: "questions", status: "answered", title: "The tone", payload: { questions: [{ id: "q1", prompt: "Which tone?", options: [{ id: "a", label: "Plain" }, { id: "b", label: "Formal" }] }] }, result: { answers: [{ questionId: "q1", optionIds: ["a"] }] }, answeredBy: "Dana", answeredAt: "2026-11-26T11:00:00.000Z" }],
  }),
  "answered-confirmation": with_({ wakeReason: "question_answered", answers: [{ kind: "confirmation", status: "rejected", title: "Delete the draft", payload: { prompt: "Delete the draft?" }, result: { reason: "Keep it." }, answeredBy: "Operator", answeredAt: "2026-11-26T11:00:00.000Z" }] }),
  "answered-checkbox": with_({ wakeReason: "question_answered", answers: [{ kind: "checkbox_confirmation", status: "accepted", title: "The sections", payload: { prompt: "Which sections stay?", options: [{ id: "a", label: "Pricing" }, { id: "b", label: "Setup" }] }, result: { selectedOptionIds: ["a"] }, answeredBy: "Operator", answeredAt: "2026-11-26T11:00:00.000Z" }] }),
  "answered-verdicts": with_({ wakeReason: "question_answered", answers: [{ kind: "item_verdicts", status: "answered", title: "The headlines", payload: { prompt: "Which headlines work?", items: [{ id: "h1", label: "Prices compared" }, { id: "h2", label: "The cheap one" }] }, result: { verdicts: [{ id: "h1", verdict: "approved" }, { id: "h2", verdict: "rejected", reason: "It reads as an insult." }] }, answeredBy: "Operator", answeredAt: "2026-11-26T11:00:00.000Z" }] }),
  "answered-suggested-tasks": with_({ wakeReason: "question_answered", answers: [{ kind: "suggested_tasks", status: "accepted", title: "Next tasks", payload: { tasks: [{ clientKey: "t1", title: "Check the links" }, { clientKey: "t2", title: "Add a table" }] }, result: { selectedClientKeys: ["t2"] }, answeredBy: "Operator", answeredAt: "2026-11-26T11:00:00.000Z" }] }),
  "no-task-member-with-open-tasks": with_({ task: null, wakeReason: "timer", wakeComments: [], teamWork: { leads: false, tasks: [{ identifier: "ACME-9", title: "Fix the link", status: "todo", assignee: "Wren", blockedReasonCode: null, blockedReasonParams: null }] } }),
  "no-task-supervision-with-team-work": with_({ task: null, wakeReason: "supervision", wake: { at: "2026-11-26T10:00:00.000Z", by: null }, wakeComments: [], wakePayload: { stalls: [] }, teamWork: { leads: true, tasks: [{ identifier: "ACME-9", title: "Fix the link", status: "todo", assignee: "Wren", blockedReasonCode: null, blockedReasonParams: null }] } }),
  "stage-task-moved-on-with-a-resolution": with_({ task: { ...stageTaskRun.task!, workProduct: { ...workProduct, stage: "Review", taskStage: taskStageOf("Draft"), resolution: "Written from the outline.", deliverable: null, done: { kind: "out" } } } }),
  "task-with-a-plan-of-no-text": with_({ plan: { ...stageTaskRun.plan!, body: "", byLead: true, acceptedAt: null } }),
  "slots-with-no-tool": with_({ connections: [], emptySlots: [{ label: "Web analytics", kind: "analytics", fallback: "The team reads the numbers that the boss pastes." }, { label: "The site", kind: "website", fallback: "" }] }),
  "runtime-faults": with_({ teamRuntimeFaults: [{ agent: "Wren", task: "ACME-7", error: "spawn ENOENT", fix: { setting: "Command", value: "claude" } }] }),
  "skills-in-the-prompt": with_({ skills: [{ slug: "starting-and-ending-a-task", description: "Open this when you start work on a task.", body: "# Starting and ending a task\nRead the task first." }] }),
  "attached-documents": with_({
    documents: [
      ...stageTaskRun.documents,
      { key: "draft", title: "Draft", body: "# Draft\nThe first line.", source: "task" },
    ],
    functionDocuments: [
      { id: "doc-1", key: "style-guide", title: "Style guide", chars: 64346, changedOn: "2026-11-20", note: "Added the rule on headings.", attached: { by: "Ada", hidden: false } },
      { id: "doc-2", key: "answers", title: "What the boss told the team", chars: 44, changedOn: "2026-11-18", note: null },
      { id: "doc-3", key: "link-map", title: "Link map", chars: 25575, changedOn: "2026-11-21", note: null, attached: { by: null, hidden: true } },
      { id: "doc-5", key: "checklist", title: "Checklist", chars: 300, changedOn: "2026-11-22", note: null, attached: { by: null, hidden: false } },
    ],
    attachedDocuments: [{ id: "doc-4", key: "brand", title: "Brand", chars: 51000, changedOn: "2026-11-19", note: "New colors.", attached: { by: "Ada", hidden: false } }],
  }),
  "resumed-session": with_({ held: buildRunPrompt(stageTaskRun).held }),
  "two-functions-of-one-entry": with_({ businessFunction: { ...stageTaskRun.businessFunction!, sameEntry: [{ name: "SEO for the shop", functionId: "fn-2", folder: "/shared/seo-for-the-shop" }] } }),
  "resumed-session-with-a-new-document": with_({ held: buildRunPrompt(stageTaskRun).held, documents: [{ key: "answers", title: "What the boss told the team", body: "# What the boss told the team\nPlain words. Short sentences.", source: "answers" }] }),
  "lead-with-outcome": with_({
    businessFunction: { ...stageTaskRun.businessFunction!, wipCap: 4, waitingToGoOut: 2, measures: [{ key: "clicks", name: "Clicks from search", origin: "https://search.google.com" }, { key: "replies", name: "Replies", origin: null }] },
    outcome: {
      byLead: true,
      northStar: {
        statement: "More readers from search.",
        body: "For people who compare vector databases before they buy.\nGood work answers the question in the first paragraph.\nNo page that reads like an advert.",
        measures: [
          { key: "clicks", name: "Clicks from search", definition: "a count, read in Search Console", current: 415, trend: 3 },
          { key: "sign-ups", name: "Sign-ups from search", definition: "a count, read in the product", current: null, trend: null },
        ],
      },
      goals: [{ id: "goal-1", measureKey: "clicks", startValue: 415, target: 480, endOn: "2026-12-20", approach: "Comparison pages.", hypothesis: "Comparison pages win clicks", current: 431, latestReading: { value: 436, readAt: "2026-11-24T08:00:00.000Z", early: false }, warnings: [] }],
      planAheadDays: 14,
      schedule: [{ day: "2026-11-27", title: "Vector database pricing", assignee: "Researcher", goalId: "goal-1" }],
      resultChecks: [{ day: null, title: "Read the result of Zep alternatives", assignee: "Editor" }],
      hypotheses: [{ title: "Comparison pages win clicks", status: "testing" }],
      maxChars: 4000,
    },
  }),
  "member-with-outcome": with_({ outcome: { byLead: false, northStar: { statement: "More readers from search.", body: null, measures: [{ key: "clicks", name: null, definition: null, current: null, trend: null }] }, goals: [], planAheadDays: 14, schedule: [], resultChecks: [], hypotheses: [], maxChars: 4000 } }),
  tools: with_({
    connections: [{ connectionId: "conn-1", name: "Composio", through: "composio", tools: [{ identity: "github", name: "GitHub", kinds: ["code"] }], notSignedIn: [] }],
  }),
  "no-shell": with_({ abilities: { runsCommands: false, readsWeb: true, fetchesFiles: false }, sharedDir: null }),
  "no-network": with_({ abilities: { runsCommands: true, readsWeb: true, fetchesFiles: false } }),
  "http-harness": with_({ tools: "http" }),
  "http-harness-lead": with_({ tools: "http", plan: { ...stageTaskRun.plan!, byLead: true, acceptedAt: null } }),
  "held-call-approved": with_({ wakeReason: "approval_approved", wakePayload: { toolActionRequestId: "r-1", toolName: "mail__send", status: "executed", result: "Sent to 3 people." } }),
  "wake-with-a-note": with_({ wakeReason: "scheduled", wakePayload: { note: "Read the build." } }),
  "bare": { agent: { name: "Wren", slug: "wren", title: "Writer", charter: "" }, company: { name: "Acme" }, task: null, wakeReason: "manual", wakeComments: [], thread: [], answers: [], documents: [], skills: [], publicUrl: null, tools: "mcp" },
};

/**
 * The sentence of each wake reason, as the wake section prints it for the stageTaskRun task. 1 stored file holds all of
 * them. The server asked for each wake, so `supervision` gives the sentence of the job.
 */
export const wakeSentences = (): string =>
  WakeReason.options
    .map((reason) => {
      const prompt = buildRunPrompt(with_({ wakeReason: reason, wake: { at: "2026-11-26T10:00:00.000Z", by: null }, wakePayload: {} })).prompt;
      const at = prompt.indexOf("## Why you run\n") + "## Why you run\n".length;
      return `${reason}: ${prompt.slice(at, prompt.indexOf("\n", at))}`;
    })
    .join("\n");
