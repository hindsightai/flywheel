/**
 * Every table, classified for the bundle. Exact: `portability-map.test.ts` asserts the keys equal
 * `EXPECTED_TABLES`, so a table added later fails until somebody decides whether it travels.
 *
 *   exported — the company's own definition; it is in the bundle.
 *   derived  — rebuilt on the other side from exported rows (a revision, a materialised run, a join row).
 *   runtime  — a record of what happened here; the fidelity report counts it and says it stays.
 *   secret   — a value, a hash, a token or a key; never in a bundle, counted by name only.
 *   instance — not a company's at all.
 */
export type Portability = "exported" | "derived" | "runtime" | "secret" | "instance";

export const TABLE_PORTABILITY: Readonly<Record<string, Portability>> = {
  access_request_dependents: "runtime",
  access_requests: "runtime",
  /** Part E1: how many acts the hold rules of one scope have seen. A sample places the next act after them. */
  act_samples: "runtime",
  agent_action_audit: "runtime",
  agent_api_keys: "secret",
  agent_permission_changes: "runtime",
  agent_skills: "exported",
  agent_task_sessions: "runtime",
  agent_wakeup_requests: "runtime",
  agents: "exported",
  aggregator_accounts: "secret",
  announcement_dismissals: "runtime",
  announcements: "instance",
  artifacts: "runtime",
  assets: "runtime",
  browser_capacity_waits: "runtime",
  browser_identities: "runtime",
  browser_instances: "runtime",
  browser_runs: "runtime",
  browser_sessions: "runtime",
  browser_settings: "runtime",
  budget_incidents: "runtime",
  budget_policies: "runtime",
  budget_reservations: "runtime",
  /** How the company arranged itself: a function it set up, its traits and its stages. The same hand as a pipeline. */
  business_functions: "exported",
  chat_conversations: "runtime",
  chat_deliveries: "runtime",
  chat_endpoints: "secret",
  slack_inbox_preferences: "runtime",
  slack_inbox_mirrors: "runtime",
  slack_inbox_deliveries: "runtime",
  slack_inbox_link_challenges: "secret",
  chat_external_principals: "runtime",
  chat_identity_links: "runtime",
  chat_message_links: "runtime",
  /** What happened to each slot here. The record stays with the instance that ran the clock. */
  commitment_slots: "runtime",
  /** What the function promises. Part of its definition, so it travels with it. */
  commitments: "exported",
  companies: "exported",
  company_exports: "runtime",
  company_import_jobs: "runtime",
  company_notes: "runtime",
  company_secret_bindings: "secret",
  company_secret_proposals: "secret",
  company_secret_versions: "secret",
  company_secrets: "secret",
  connection_grant_delegations: "secret",
  connection_grants: "secret",
  /** Who can use one tool of a connection. It means nothing without that connection, so it is classed as the connection is. */
  connector_agent_off: "secret",
  connector_app_snapshots: "runtime",
  connector_app_syncs: "runtime",
  connector_scope_teams: "secret",
  connector_scopes: "secret",
  cost_events: "runtime",
  /** Each call to the decision model. A record of what happened here, as the review checks are. */
  decisions: "runtime",
  /** What the function tracks and produces, with its field list. A declaration, like a pipeline's intake form. */
  work_type_versions: "exported",
  evidence_types: "exported",
  evidence_type_versions: "exported",
  final_stage_policies: "exported",
  work_product_evidence: "runtime",
  work_evidence_claims: "runtime",
  work_evidence_targets: "runtime",
  legacy_lookback_documents: "runtime",
  deliverable_types: "exported",
  document_annotation_comments: "runtime",
  document_annotations: "runtime",
  document_review_submissions: "runtime",
  document_revisions: "derived",
  document_write_operations: "runtime",
  documents: "exported",
  environment_leases: "runtime",
  environments: "runtime",
  /** A test the team runs: question, choice, decision. Part of how the function works, so it travels. */
  experiments: "exported",
  /** Every reading taken here. A record of what happened, so it stays with the instance that read it. */
  facts: "runtime",
  result_check_measures: "runtime",
  feedback_decision_revisions: "runtime",
  feedback_decisions: "runtime",
  folder_items: "runtime",
  folders: "runtime",
  /** When a function first reached each milestone. A record of what happened here. */
  function_milestones: "runtime",
  /** Where each function is on its getting-started path. A record of what happened here. */
  function_path_steps: "runtime",
  /** The daily pace of each goal, from the time the server judged a goal. No code reads or writes it now. Classed as goals are. */
  goal_paces: "exported",
  /** A short target that tests a hypothesis. Part of how the function works, so it travels, as a test does. */
  goals: "exported",
  /** What the team believes moves a measure. Part of how the function works, so it travels, as a test does. */
  hypotheses: "exported",
  instance_database_backups: "instance",
  instance_settings: "instance",
  /** Which facts a number reads, over what period. Part of the function's definition, so it travels. */
  kpis: "exported",
  labels: "exported",
  /** What the function reports and what reads it. A declaration, like a deliverable type. */
  measures: "exported",
  /** A north star's daily values. Classed as the north star is. */
  north_star_days: "exported",
  /** The measures of a north star. Classed as the north star is. */
  north_star_measures: "exported",
  /** The outcome the function works toward. Part of its definition, so it travels. */
  north_stars: "exported",
  /** A connect that waits for its aggregator. An hour of state; it does not travel. */
  custom_mcp_drafts: "runtime",
  pending_connects: "runtime",
  // Team content travels through its existing records. Target IDs, grants and deployment history are instance-local.
  package_account_bindings: "secret",
  package_revision_account_bindings: "secret",
  package_apply_receipts: "runtime",
  package_installation_revisions: "runtime",
  package_installations: "runtime",
  package_provisioning_intents: "runtime",
  package_releases: "instance",
  package_run_revisions: "runtime",
  package_submissions: "runtime",
  package_target_artifacts: "instance",
  package_vendored_chunks: "instance",
  pipeline_stages: "exported",
  pipeline_transitions: "exported",
  pipelines: "exported",
  plugin_company_settings: "runtime",
  plugin_config: "secret",
  plugin_job_runs: "runtime",
  plugin_job_schedules: "runtime",
  plugin_lifecycle_acknowledgments: "runtime",
  plugin_logs: "runtime",
  plugin_managed_resources: "runtime",
  plugin_migrations: "instance",
  plugin_state: "runtime",
  plugin_webhook_deliveries: "runtime",
  plugins: "instance",
  public_mcp_clients: "secret",
  public_mcp_deliveries: "runtime",
  public_mcp_device_requests: "secret",
  public_mcp_file_tickets: "secret",
  catalog_start_receipts:"runtime",
  inbox_subjects:"runtime",
  request_threads: "runtime",
  request_thread_sources: "runtime",
  request_thread_messages: "runtime",
  request_thread_attachments: "runtime",
  request_thread_attempts: "runtime",
  request_thread_readers: "runtime",
  request_thread_commands: "runtime",
  request_decision_deliveries: "runtime",
  request_review_obligations: "runtime",
  inbox_feedback_receipts:"runtime",
  public_mcp_receipts: "runtime",
  public_mcp_subscriptions: "secret",
  public_mcp_grants: "secret",
  public_mcp_requests: "runtime",
  public_mcp_tokens: "secret",
  queued_comments: "runtime",
  /** Part C: the answer of each review to the check of a rule. A record of reviews here. */
  review_checks: "runtime",
  routine_revisions: "derived",
  routine_runs: "runtime",
  /** Plan 2026-11-24, Part B: the skills a routine names. The bundle routine carries them as slugs. */
  routine_skills: "exported",
  routine_triggers: "exported",
  routines: "exported",
  /** Part C: what each note of the person did to the rules. A record of notes here. */
  rule_hits: "runtime",
  /** Part D: the task that asks a team's lead to change the plan for a rule. It stays here, as the rule hits do. */
  rule_tasks: "runtime",
  /**
   * The person's rules, the guardrails and the entry's rules. Part of the function's definition, as stops were.
   * The bundle does not carry them yet, so a rule a person wrote is lost on import.
   */
  rules: "exported",
  run_events: "runtime",
  run_logs: "runtime",
  run_usage_receipts: "runtime",
  run_worker_leases: "runtime",
  harness_runtimes: "runtime",
  harness_observations: "runtime",
  run_watchdog_decisions: "runtime",
  runs: "runtime",
  secret_access_events: "runtime",
  secret_provider_configs: "secret",
  /** Part D: a line of a skill that a person rule changed. It stays here, as the rule hits do. */
  skill_catalog_reviews: "runtime",
  skill_comments: "runtime",
  skill_files: "exported",
  skill_policies: "runtime",
  skill_sources: "secret",
  skill_stars: "runtime",
  skill_test_inputs: "runtime",
  skill_test_runs: "runtime",
  skill_versions: "derived",
  skills: "exported",
  /** Who changed the description, the owner or the skill of a stage, and when. It stays here, as the rule hits do. */
  stage_changes: "runtime",
  status_card_updates: "runtime",
  status_cards: "runtime",
  summary_slot_revisions: "runtime",
  summary_slots: "runtime",
  supervisor_actions: "instance",
  task_activity: "runtime",
  /** Which documents the maker of a task chose for it. A record of the work here, as the task relations are. */
  task_attached_documents: "runtime",
  task_attachments: "runtime",
  task_blockers: "runtime",
  task_checkouts: "runtime",
  task_comments: "exported",
  task_inbox_archives: "runtime",
  task_inbox_dismissals: "runtime",
  task_interactions: "runtime",
  task_labels: "exported",
  task_namespaces: "runtime", // Reserved locally, including keys for deleted teams.
  task_read_states: "runtime",
  task_relations: "runtime",
  tasks: "exported",
  /** How a team works, in the person's words. What the organization learned, so it is classed as the rules are. */
  /** The old addresses of a team on this instance. A link to them points at this instance, so they stay. */
  team_previous_slugs: "runtime",
  /** A test that compares periods. Part of how the function works, so it travels, as a test does. */
  team_tests: "exported",
  /** The company's own structure: a team it set up, and the agent leading it. Agents are exported too. */
  teams: "exported",
  tool_access_audit_events: "runtime",
  tool_action_requests: "runtime",
  tool_applications: "runtime",
  tool_call_events: "runtime",
  tool_catalog_entries: "runtime",
  tool_connections: "secret",
  tool_invocations: "runtime",
  /** A mistake with a tool and its fix. What the organization learned, so it is classed as the rules are. */
  tool_mcp_gateway_sessions: "secret",
  tool_mcp_gateway_tokens: "secret",
  tool_mcp_gateways: "runtime",
  /** The person's setting for each tool of a connection. A connection does not travel, so its settings stay too. */
  tool_permissions: "runtime",
  tool_policies: "runtime",
  tool_profile_bindings: "runtime",
  tool_profile_entries: "runtime",
  tool_profiles: "runtime",
  tool_rate_limit_counters: "runtime",
  tool_runtime_slots: "runtime",
  tool_stdio_templates: "runtime",
  user_company_preferences: "runtime",
  user_inbox_agent_policies: "runtime",
  user_secret_definitions: "secret",
  user_sidebar_preferences: "runtime",
  users: "instance",
  /** The person's setting for web search and web fetch. A setting of this install, as the settings of a connection are. */
  web_tool_permissions: "runtime",
  /** A source-instance review receipt stays with its local task and bank delivery queue. */
  work_product_commissions: "runtime",
  work_product_lookback_history: "runtime",
  work_product_internal_releases: "runtime",
  work_product_lookbacks: "runtime",
  task_results: "runtime",
  work_product_revision_sources: "runtime",
  work_product_memory_banks: "runtime",
  work_product_memory_cases: "runtime",
  /** What a work product went through. It travels with the work product. */
  work_product_activity: "exported",
  /** The things a function makes or tracks, with their stage. They travel with the tasks that work on them. */
  work_products: "exported",
  // The source run and the Studio observation belong to the instance that verified the upload.
};
