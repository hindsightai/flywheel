/**
 * What a tool call reads as in a thread or a transcript. The model sees `mcp__hindsight_os__hos_list_tasks`; the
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
  list_document_revisions: "Read a document's revisions",
  list_projects: "Listed the projects",
  get_project: "Read a project",
  create_task: "Created a task",
  update_task: "Updated a task",
  create_work_product: "Created a work product",
  move_work_product: "Moved a work product to a stage",
  list_work_products: "Listed the work products",
  get_work_product: "Read a work product",
  update_work_product: "Updated a work product",
  read_deliverable: "Read the deliverable of a work product",
  write_deliverable: "Wrote a new version of the deliverable",
  hand_over: "Handed over a deliverable",
  record_reading: "Recorded a reading",
  record_lookback: "Recorded a look-back",
  read_progress: "Read the team's progress",
  list_deliverable_types: "Read the team's deliverable types",
  propose_rule: "Proposed a rule",
  write_plan: "Wrote the plan",
  request_plan_approval: "Asked the person to accept the plan",
  suggest_connection: "Suggested a tool",
  declare_deliverable_type: "Declared a deliverable type",
  declare_measure: "Declared a number to report",
  create_routine: "Created a routine",
  raise_agent_budget: "Raised an agent's budget",
  checkout_task: "Checked out a task",
  release_task: "Released a task",
  add_comment: "Added a comment",
  report_progress: "Reported progress",
  upsert_document: "Wrote a document",
  suggest_tasks: "Suggested tasks",
  request_review: "Asked for a review",
  block_task: "Marked the task blocked",
  set_dependencies: "Set the task's dependencies",
  schedule_wake: "Scheduled a wake",
  reassign_task: "Reassigned a task",
  hire_agent: "Hired an agent",
  ask_user_questions: "Asked the operator a question",
  request_approval: "Asked for approval",
  request_credential: "Asked for a credential",
  request_access: "Asked for access to an account",
  list_connections: "Listed the connections",
  company_status: "Read the company's status",
  task_history: "Read a task's history",
  run_transcript: "Read a run's transcript",
  plan_tree: "Read the task tree",
  supervisor_log: "Read the supervisor's log",
  wake_agent: "Woke an agent",
  pause_agent: "Paused an agent",
  resume_agent: "Resumed an agent",
  clear_agent_error: "Cleared an agent's error",
  cancel_run: "Cancelled a run",
  retry_run: "Retried a run",
  force_release: "Force-released a task",
  raise_budget: "Raised a budget",
  record_finding: "Recorded a finding",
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

/** `mcp__hindsight_os__hos_list_tasks` → `list_tasks`; `hos_notion__search_pages` → `notion__search_pages`. */
export function bareToolName(raw: string): string {
  const withoutServer = raw.replace(/^mcp__[^_]+(?:_[^_]+)*?__(?=hos_)/, "").replace(/^mcp__[A-Za-z0-9-]+__/, "");
  return withoutServer.replace(/^hos_/, "");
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
    if (application === "hindsight_browser" && BROWSER[action]) return { label: BROWSER[action], known: true, raw };
    return { label: `Used ${titleCase(humanize(application))} to ${humanize(action)}`, known: false, raw };
  }
  return { label: `Used ${humanize(name)}`, known: false, raw };
}
