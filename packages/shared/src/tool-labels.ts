import type { HostedBrowserToolName, LocalBrowserToolName } from "./domain/browsers";

/**
 * What a tool call reads as in a thread or a transcript. The model sees `mcp__flywheel__flywheel_list_tasks`; the
 * person reading the run should see "Listed the tasks". One sentence per tool the company offers, one per browser
 * action, one per tool a coding harness brings of its own; a connection's tool names the connection; anything
 * else is humanised rather than shown raw.
 */
const COMPANY: Record<string, string> = {
  me: "Checked who it is",
  inbox: "Read its inbox",
  list_agents: "Listed the agents",
  get_agent: "Looked up an agent",
  list_tasks: "Listed the tasks",
  get_task: "Read a task",
  get_task_context: "Read the task's context",
  list_comments: "Read the comments",
  list_documents: "Listed the documents",
  get_document: "Read a document",
  read_document_review: "Read a document review",
  respond_to_review_comment: "Responded to a review comment",
  list_document_revisions: "Read a document's revisions",
  list_projects: "Listed the projects",
  get_project: "Read a project",
  create_task: "Created a task",
  update_task: "Updated a task",
  cancel_task: "Cancelled a task, or asked to",
  create_work_product: "Created a work product",
  move_work_product: "Moved a work product to a stage",
  find_similar_work: "Searched past work",
  read_similar_work: "Read a past case",
  get_work_memory_context: "Read work memory settings",
  write_work_memory_source: "Wrote a shareable case summary",
  record_work_summary: "Recorded a work summary",
  get_feedback_context: "Read feedback sources",
  record_feedback_decision: "Recorded a feedback decision",
  read_feedback_decision: "Read a feedback decision",
  reflect_on_feedback_decisions: "Searched past feedback decisions",
  read_lookback_source: "Read a lookback source",
  complete_lookback: "Completed a work product lookback",
  reflect_on_lookbacks: "Searched earlier lookbacks",
  reconcile_publication: "Recorded a published revision",
  record_work_product_evidence: "Recorded final-stage evidence",
  configure_work_product_evidence: "Configured final-stage evidence",
  manage_work_definition: "Reviewed the work type definition",
  record_review: "Answered the checks of a review",
  stop_work_product: "Stopped a work product",
  list_work_products: "Listed the work products",
  get_work_product: "Read a work product",
  update_work_product: "Updated a work product",
  request_delivery_review: "Requested review of the results",
  record_delivery_review: "Recorded the review decision",
  read_delivery: "Checked the assignment results",
  set_delivery_spec: "Defined the intended results",
  save_work_product: "Saved an assignment result",
  read_deliverable: "Read the deliverable of a work product",
  write_deliverable: "Wrote a new version of the deliverable",
  hand_over: "Handed over a deliverable",
  read_task_file: "Read a task file",
  attach_file: "Attached a file to the task",
  collect_source_readings: "Collected source readings",
  report_result_check: "Reported a result check",
  record_reading: "Recorded a reading",
  use_skill: "Named the skill of the task",
  read_dashboard_layout: "Read the function dashboard",
  update_dashboard_layout: "Updated the function dashboard",
  read_progress: "Read the team's progress",
  list_deliverable_types: "Read the team's deliverable types",
  propose_rule: "Proposed a rule",
  write_plan: "Wrote the plan",
  request_plan_approval: "Asked to accept the plan",
  change_testing: "Turned testing on or off, or asked to",
  change_pacing: "Changed the pacing, or asked to",
  read_north_star: "Read the north star",
  propose_north_star_change: "Changed the north star, or asked to",
  list_hypotheses: "Read the hypotheses",
  propose_hypothesis: "Proposed a hypothesis",
  decide_hypothesis: "Decided a hypothesis, or asked to",
  list_goals: "Read the goals",
  set_goal: "Set a goal, or asked to",
  change_goal: "Changed a goal, or asked to",
  decide_goal: "Ended a goal, or asked to",
  hold_plan: "Added no work for a goal now",
  read_plan_needs: "Read why the team needs a plan",
  start_team_test: "Started a team test",
  decide_team_test: "Decided a team test",
  schedule_work: "Put work on the schedule, or asked to",
  change_scheduled_work: "Moved or cancelled scheduled work, or asked to",
  suggest_connection: "Suggested a tool",
  retire_agent: "Retired an agent, or asked to",
  create_team: "Created a team, or asked to",
  create_function: "Created a business function, or asked to",
  install_catalog_entry: "Installed a catalog entry, or asked to",
  declare_deliverable_type: "Declared a deliverable type",
  inspect_measures: "Read the team's measurement sources",
  configure_metric_source: "Configured a measurement source",
  rename_measure: "Renamed a measure",
  declare_measure: "Declared a number to report",
  set_target: "Set a target",
  set_cadence: "Set the cadence",
  start_experiment: "Started a test",
  list_experiments: "Read the tests",
  decide_experiment: "Decided a test",
  create_routine: "Created a routine",
  list_routines: "Read the routines",
  update_routine: "Changed a routine",
  delete_routine: "Deleted a routine",
  list_skills: "Read the team's skills",
  get_skill: "Read a skill",
  write_skill: "Wrote a skill",
  edit_skill: "Changed 1 part of a skill",
  list_stages: "Read the stages",
  update_stage: "Changed a stage",
  add_stage: "Added a stage",
  remove_stage: "Removed a stage",
  list_rules: "Read the rules",
  list_notes_of_the_person: "Read the notes of the boss",
  checkout_task: "Checked out a task",
  release_task: "Released a task",
  add_comment: "Added a comment",
  report_progress: "Reported progress",
  upsert_document: "Wrote a document",
  edit_document: "Changed 1 part of a document",
  change_charter: "Changed a charter",
  suggest_tasks: "Suggested tasks",
  request_task_changes: "Sent the work back for revision",
  request_review: "Asked for a review",
  block_task: "Marked the task blocked",
  set_dependencies: "Set the task's dependencies",
  schedule_wake: "Scheduled a wake",
  transfer_delegation: "Transferred outstanding work to another task",
  reassign_task: "Reassigned a task",
  hire_agent: "Hired an agent",
  ask_user_questions: "Asked the boss a question",
  reply_to_message: "Replied in the inbox",
  reply_to_request: "Replied to the boss",
  withdraw_question: "Withdrew a question to the boss",
  request_approval: "Asked for approval",
  request_credential: "Asked for a credential",
  request_access: "Asked for access to an account",
  list_access_requests: "Listed access requests",
  recheck_access_request: "Requested another access check",
  acknowledge_access_answer: "Acknowledged an informational reply",
  classify_access_request: "Identified the resource an access request needs",
  verify_access: "Checked access to the requested account",
  list_connections: "Listed the connections",
  create_project: "Created a project",
  api_request: "Called the API",
};

const BROWSER: Record<string, string> = {
  browser_start: "Opened a browser",
  browser_status: "Looked at the page",
  browser_navigate: "Went to a page",
  browser_click: "Clicked on the page",
  browser_type: "Typed on the page",
  browser_press: "Pressed a key",
  browser_scroll: "Scrolled the page",
  browser_read: "Read the page",
  browser_screenshot: "Took a screenshot",
  browser_end: "Closed the browser",
  browser_cancel: "Stopped the browser's run",
  browser_continue: "Gave the browser a follow-up",
  browser_sessions: "Listed its browsers",
  browser_profiles: "Listed the saved logins",
};

/**
 * What each browser tool does, as a phrase in the present tense. The Tools page names each setting with it, such as
 * "close a browser window". The type makes the map name every tool of both browsers.
 */
const BROWSER_PHRASES: Record<LocalBrowserToolName | HostedBrowserToolName, string> = {
  browser_start: "open a browser window",
  browser_status: "look at the page",
  browser_navigate: "go to a page",
  browser_click: "click on the page",
  browser_deliver_revision: "deliver the approved revision",
  browser_upload: "upload a file to the page",
  browser_type: "type on the page",
  browser_press: "press a key",
  browser_scroll: "scroll the page",
  browser_read: "read the page",
  browser_screenshot: "take a screenshot",
  browser_end: "close a browser window",
  browser_cancel: "stop the browser's run",
  browser_continue: "give the browser a follow-up",
  browser_sessions: "list its browsers",
  browser_profiles: "list the saved logins",
};

const BUILT_IN_PHRASES: ReadonlySet<string> = new Set(Object.values(BROWSER_PHRASES));

/** True when this phrase is the phrase of a built-in tool. The title of a held call names such a tool by it. */
export const isBuiltInToolPhrase = (phrase: string): boolean => BUILT_IN_PHRASES.has(phrase);

/** The phrase of the `*` row of a connection on the Tools page. The row holds every tool that has no row of its own. */
export const EVERY_OTHER_TOOL = "Every other tool";

/**
 * The phrase of one tool on the Tools page. A built-in browser tool takes its phrase from `BROWSER_PHRASES`. Any
 * other tool gives its own name in lower-case words: `delete_file` is "delete file".
 */
export function toolPermissionPhrase(toolName: string, builtIn: boolean): string {
  if (toolName === "*") return EVERY_OTHER_TOOL;
  const phrase = builtIn ? (BROWSER_PHRASES as Readonly<Record<string, string>>)[toolName] : undefined;
  return phrase ?? humanize(toolName).toLowerCase();
}

/** Tools a coding harness brings of its own: Claude Code's and Codex's names. */
const HARNESS: Record<string, string> = {
  ToolSearch: "Looked up a tool",
  Read: "Read a file",
  Write: "Wrote a file",
  Edit: "Edited a file",
  MultiEdit: "Edited files",
  NotebookEdit: "Edited a notebook",
  Bash: "Ran a command",
  Glob: "Searched for files",
  Grep: "Searched the code",
  WebFetch: "Fetched a web page",
  WebSearch: "Searched the web",
  TodoWrite: "Updated its checklist",
  Task: "Delegated to a sub-agent",
  Agent: "Delegated to a sub-agent",
  AskUserQuestion: "Asked a question",
  Skill: "Used a skill",
  shell: "Ran a command",
  apply_patch: "Edited files",
  update_plan: "Updated its plan",
  web_search: "Searched the web",
  web_open_page: "Opened a web page",
  web_browse: "Read web pages",
  web_find_in_page: "Searched in a web page",
  command_execution: "Ran a command",
  file_change: "Edited files",
  todo_list: "Updated its checklist",
};

export interface ToolCallDescription {
  /** The sentence shown in the thread. */
  label: string;
  /** Known to this product, or a best effort over the raw name. */
  known: boolean;
  /** The name as the model called it, for the hover and the details. */
  raw: string;
}

const humanize = (name: string): string => name.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
const titleCase = (words: string): string => words.replace(/(^|\s)\S/g, (c) => c.toUpperCase());

/** `mcp__flywheel__flywheel_list_tasks` → `list_tasks`; `flywheel_notion__search_pages` → `notion__search_pages`. */
export function bareToolName(raw: string): string {
  const withoutServer = raw.replace(/^mcp__[^_]+(?:_[^_]+)*?__(?=flywheel_)/, "").replace(/^mcp__[A-Za-z0-9-]+__/, "");
  return withoutServer.replace(/^flywheel_/, "");
}

export function describeToolCall(raw: string): ToolCallDescription {
  const name = bareToolName(raw);
  if (COMPANY[name]) return { label: COMPANY[name], known: true, raw };
  if (BROWSER[name]) return { label: BROWSER[name], known: true, raw };
  if (HARNESS[name]) return { label: HARNESS[name], known: true, raw };
  // A connection's tool: `<application key>__<the tool's own name>`.
  const split = name.indexOf("__");
  if (split > 0) {
    const application = name.slice(0, split);
    const action = name.slice(split + 2);
    if (application === "flywheel_browser" && BROWSER[action]) return { label: BROWSER[action], known: true, raw };
    return { label: `Used ${titleCase(humanize(application))} to ${humanize(action)}`, known: false, raw };
  }
  return { label: `Used ${humanize(name)}`, known: false, raw };
}

/**
 * A tool's name as a person reads it, as a noun phrase: "Manage Composio connections", "Create page". Every screen
 * that names a tool shows this or the server's own label, and never the tool's name. `describeToolCall` is the
 * sentence for a call that happened; this is the name for a call that waits, a rule, or a row.
 *
 * Tool names are written for programs: `composio__COMPOSIO_MANAGE_CONNECTIONS`, `mcp__flywheel__flywheel_update_task`,
 * `GOOGLE_SEARCH_CONSOLE_LIST_SITES`. The person saw them on task titles, approvals, sentences and the thread.
 */
/** Composio's own tools, which run or manage other tools. Their names say nothing a person can use. */
const COMPOSIO_TOOLS: Readonly<Record<string, string>> = {
  COMPOSIO_MULTI_EXECUTE_TOOL: "Run Composio tools",
  COMPOSIO_EXECUTE_TOOL: "Run a Composio tool",
  COMPOSIO_MANAGE_CONNECTIONS: "Manage Composio connections",
  COMPOSIO_SEARCH_TOOLS: "Find Composio tools",
  COMPOSIO_GET_TOOL_SCHEMAS: "Read Composio tool details",
};

/** Words that keep their capitals. */
const KEEP = new Map(["api", "cms", "crm", "csv", "id", "json", "mcp", "pdf", "seo", "sql", "url", "ui"].map((word) => [word, word.toUpperCase()]));

/** `GOOGLE_SEARCH_CONSOLE_LIST_SITES` or `createPage` as "Google search console list sites" or "Create page". */
function words(name: string): string {
  const parts = name
    .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .split(/[\s_\-.]+/u)
    .filter(Boolean)
    .map((part) => part.toLowerCase())
    .map((part) => KEEP.get(part) ?? part);
  const text = parts.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function toolDisplayName(name: string): string {
  let bare = name.trim();
  if (bare === "") return "a tool";
  // A label the server already wrote, such as "Google Search Console: list sites". A tool name has no space.
  if (/\s/u.test(bare)) return bare;
  bare = bareToolName(bare);
  // `<connection>__<tool>`: the agent-facing name of a connector tool.
  if (bare.includes("__")) bare = bare.slice(bare.lastIndexOf("__") + 2);
  return COMPOSIO_TOOLS[bare.toUpperCase()] ?? words(bare);
}

/** A tool name inside text: `composio__COMPOSIO_MANAGE_CONNECTIONS`, `mcp__flywheel__flywheel_update_task`, `COMPOSIO_SEARCH_TOOLS`. */
const TOOL_NAME_IN_TEXT = /\b(?:mcp__[A-Za-z0-9_-]+|[A-Za-z0-9-]+__[A-Za-z0-9_.-]+|COMPOSIO_[A-Z0-9_]+)\b/gu;

/**
 * Text with every tool name in it written in words. A title or a sentence that was stored with a tool name in it,
 * such as "Approve composio__COMPOSIO_MANAGE_CONNECTIONS for Marketing team", reads "Approve Manage Composio
 * connections for Marketing team". Every screen runs stored text through this before it shows it.
 */
export function toolNamesInWords(text: string): string {
  return text.replace(TOOL_NAME_IN_TEXT, (name) => toolDisplayName(name));
}
