/**
 * Every table in `hindsight_os`, by name, exactly.
 *
 * `migrate.test.ts` asserts the migrated schema equals this list, so a table nobody listed fails the suite.
 * P6b W14 reads it too: `portability-map.test.ts` asserts every table here is classified as exported, derived,
 * runtime, secret or instance — so a table added later fails until somebody decides whether it travels.
 */
export const EXPECTED_TABLES = [
  "access_requests", "agent_action_audit", "agent_api_keys", "agent_permission_changes", "agent_skills", "agent_task_sessions", "agent_wakeup_requests", "agents",
  "aggregator_accounts", "announcement_dismissals", "announcements", "approval_comments", "approvals", "artifacts",
  "assets", "board_api_keys", "browser_identities",
  "browser_instances", "browser_runs", "browser_sessions", "browser_settings", "budget_incidents", "budget_policies", "budget_reservations", "business_functions", "case_attachments", "case_blockers", "case_events", "case_labels", "case_task_links", "cases",
  "chat_conversations",
  "chat_deliveries", "chat_endpoints", "chat_external_principals", "chat_identity_links", "chat_message_links",   "cli_auth_challenges", "commitment_slots", "commitments", "companies", "company_exports", "company_import_jobs", "company_members", "company_notes",   "company_secret_bindings", "company_secret_proposals", "company_secret_versions", "company_secrets",
  "connection_grant_delegations", "connection_grants", "connector_app_snapshots", "connector_app_syncs", "cost_events",
  "decision_model_settings", "decision_queue_items", "decision_queues", "decision_retention",
  "decision_training_examples", "decision_triage", "decisions", "deliverable_types",
  "document_annotation_comments", "document_annotations",
  "document_revisions", "documents", "environment_leases", "environments", "facts", "folder_items", "folders",
  "hindsight_links", "instance_database_backups", "instance_settings", "instance_user_roles", "invites",
  "join_requests", "kpis", "labels", "measures",
  "pipeline_automation_executions", "pipeline_stages", "pipeline_transitions", "pipelines",
  "plugin_company_settings", "plugin_config", "plugin_job_runs", "plugin_job_schedules", "plugin_lifecycle_acknowledgments",
  "plugin_logs", "plugin_managed_resources", "plugin_migrations", "plugin_state", "plugin_webhook_deliveries", "plugins",
  "principal_permission_grants", "projects",
  "public_mcp_clients", "public_mcp_deliveries", "public_mcp_device_requests", "public_mcp_file_tickets", "public_mcp_grants", "public_mcp_receipts", "public_mcp_requests", "public_mcp_subscriptions", "public_mcp_tokens", "queued_comments", "resource_memberships", "routine_revisions", "routine_runs", "routine_triggers", "routines", "rules", "run_events", "run_logs",
  "run_usage_receipts", "run_watchdog_decisions", "runs", "secret_access_events", "secret_provider_configs",
  "sessions", "skill_comments", "skill_files", "skill_policies", "skill_sources", "skill_stars", "skill_test_inputs",
  "skill_test_runs", "skill_versions", "skills", "status_card_updates", "status_cards", "stops", "summary_slot_revisions", "summary_slots", "supervisor_actions", "supervisor_findings", "supervisor_limits",
  "task_activity", "task_approvals", "task_attachments", "task_blockers", "task_checkouts", "task_comments",
  "task_inbox_archives", "task_inbox_dismissals", "task_interactions", "task_labels", "task_read_states",
  "task_relations", "tasks", "teams", "tool_access_audit_events", "tool_action_requests", "tool_applications",
  "tool_call_events", "tool_catalog_entries", "tool_connections", "tool_invocations", "tool_mcp_gateway_sessions",
  "tool_mcp_gateway_tokens", "tool_mcp_gateways", "tool_policies", "tool_profile_bindings", "tool_profile_entries",
  "tool_profiles", "tool_rate_limit_counters", "tool_runtime_slots", "tool_stdio_templates",
  "user_company_preferences", "user_credentials", "user_inbox_agent_policies", "user_secret_definitions",
  "user_sidebar_preferences", "users", "verifications",
];
