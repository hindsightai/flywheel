/**
 * What a tool call reads as in a thread or a transcript. The model sees `mcp__hindsight_os__hos_list_goals`; the
 * person reading the run should see "Listed the goals". One sentence per tool the company offers, one per browser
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
  list_goals: "Listed the goals",
  get_goal: "Read a goal",
  create_task: "Created a task",
  update_task: "Updated a task",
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
  raise_decision: "Raised a decision",
  get_decisions: "Read its decisions",
  get_approval_context: "Checked an approval",
  request_credential: "Asked for a credential",
  request_access: "Asked for access to an account",
  company_status: "Read the company's status",
  task_history: "Read a task's history",
  run_transcript: "Read a run's transcript",
  plan_tree: "Read the plan",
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
  draft_okr_tree: "Put the objective tree on the desk",
  start_decomposition: "Started the breakdown",
  set_shape: "Changed the shape of the company",
  mark_okr_agreed: "Marked the objective agreed",
  propose_team: "Proposed a team",
  record_fact: "Recorded a fact",
  record_assumption: "Recorded an assumption",
  resolve_assumption: "Resolved an assumption",
  report_key_result: "Reported a key result",
  create_project: "Created a project",
  attach_deliverable: "Attached the deliverable",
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

/** `mcp__hindsight_os__hos_list_goals` → `list_goals`; `hos_notion__search_pages` → `notion__search_pages`. */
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
