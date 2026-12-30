/**
 * Every table in `flywheel`, by name, exactly.
 *
 * `migrate.test.ts` asserts the migrated schema equals this list, so a table nobody listed fails the suite.
 * P6b W14 reads it too: `portability-map.test.ts` asserts every table here is classified as exported, derived,
 * runtime, secret or instance — so a table added later fails until somebody decides whether it travels.
 */
export const EXPECTED_TABLES = [
 "access_request_dependents", "access_requests", "act_samples", "agent_action_audit", "agent_api_keys", "agent_permission_changes", "agent_skills", "agent_task_sessions", "agent_wakeup_requests", "agents",
 "aggregator_accounts", "announcement_dismissals", "announcements", "artifacts",
 "assets", "browser_capacity_waits", "browser_identities",
 "browser_instances", "browser_runs", "browser_sessions", "browser_settings", "budget_incidents", "budget_policies", "budget_reservations", "business_functions",
  "catalog_start_receipts",
 "chat_conversations",
 "chat_deliveries", "chat_endpoints", "chat_external_principals", "chat_identity_links", "chat_message_links", "commitment_slots", "commitments", "companies", "company_exports", "company_import_jobs", "company_notes", "company_secret_bindings", "company_secret_proposals", "company_secret_versions", "company_secrets",
 "connection_grant_delegations", "connection_grants", "connector_agent_off", "connector_app_snapshots", "connector_app_syncs", "connector_scope_teams", "connector_scopes", "cost_events",
 "custom_mcp_drafts",
 "decisions", "deliverable_types",
 "document_annotation_comments", "document_annotations", "document_review_submissions",
 "document_revisions", "document_write_operations", "documents", "environment_leases", "environments", "evidence_type_versions", "evidence_types", "experiments", "facts", "feedback_decision_revisions", "feedback_decisions", "final_stage_policies", "folder_items", "folders", "function_milestones", "function_path_steps", "goal_paces", "goals",
 "harness_observations", "harness_runtimes", "hypotheses", "inbox_feedback_receipts", "inbox_subjects", "instance_database_backups", "instance_settings",
 "kpis", "labels", "legacy_lookback_documents", "measures", "north_star_days", "north_star_measures", "north_stars",
 "package_account_bindings", "package_apply_receipts", "package_installation_revisions", "package_installations", "package_provisioning_intents", "package_releases", "package_revision_account_bindings", "package_run_revisions", "package_submissions", "package_target_artifacts", "package_vendored_chunks",
 "pending_connects", "pipeline_stages", "pipeline_transitions", "pipelines",
 "plugin_company_settings", "plugin_config", "plugin_job_runs", "plugin_job_schedules", "plugin_lifecycle_acknowledgments",
 "plugin_logs", "plugin_managed_resources", "plugin_migrations", "plugin_state", "plugin_webhook_deliveries", "plugins",
 "public_mcp_clients", "public_mcp_deliveries", "public_mcp_device_requests", "public_mcp_file_tickets", "public_mcp_grants", "public_mcp_receipts", "public_mcp_requests", "public_mcp_subscriptions", "public_mcp_tokens", "queued_comments",
 "request_decision_deliveries", "request_review_obligations", "request_thread_attachments", "request_thread_attempts", "request_thread_commands", "request_thread_messages", "request_thread_readers", "request_thread_sources", "request_threads",
 "result_check_measures", "review_checks", "routine_revisions", "routine_runs", "routine_skills", "routine_triggers", "routines", "rule_hits", "rule_tasks", "rules", "run_events", "run_logs",
 "run_usage_receipts", "run_watchdog_decisions", "run_worker_leases", "runs", "secret_access_events", "secret_provider_configs",
 "skill_catalog_reviews", "skill_comments", "skill_files", "skill_policies", "skill_sources", "skill_stars", "skill_test_inputs",
 "skill_test_runs", "skill_versions", "skills", "slack_inbox_deliveries", "slack_inbox_link_challenges", "slack_inbox_mirrors", "slack_inbox_preferences", "stage_changes", "status_card_updates", "status_cards", "summary_slot_revisions", "summary_slots", "supervisor_actions",
 "task_activity", "task_attached_documents", "task_attachments", "task_blockers", "task_checkouts", "task_comments",
 "task_inbox_archives", "task_inbox_dismissals", "task_interactions", "task_labels", "task_namespaces", "task_read_states",
 "task_relations", "task_results", "tasks", "team_previous_slugs", "team_tests", "teams", "tool_access_audit_events", "tool_action_requests", "tool_applications",
 "tool_call_events", "tool_catalog_entries", "tool_connections", "tool_invocations", "tool_mcp_gateway_sessions",
 "tool_mcp_gateway_tokens", "tool_mcp_gateways", "tool_permissions", "tool_policies", "tool_profile_bindings", "tool_profile_entries",
 "tool_profiles", "tool_rate_limit_counters", "tool_runtime_slots", "tool_stdio_templates",
 "user_company_preferences", "user_inbox_agent_policies", "user_secret_definitions",
 "user_sidebar_preferences", "users", "web_tool_permissions", "work_evidence_claims", "work_evidence_targets", "work_product_activity", "work_product_commissions", "work_product_evidence", "work_product_internal_releases", "work_product_lookback_history", "work_product_lookbacks", "work_product_memory_banks", "work_product_memory_cases", "work_product_revision_sources", "work_products", "work_type_versions",
];
