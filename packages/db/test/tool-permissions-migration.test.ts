import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { MIGRATIONS_DIR } from "../src/migrate";
import { createTestDatabase, type TestDatabase } from "../src/testing";

const FILE = "0098_tool_permissions_from_rules.sql";

interface PermissionRow {
  business_function_id: string | null;
  connection_id: string;
  tool_name: string;
  permission: string;
  set_by_kind: string;
}

interface RuleRow {
  id: string;
  act: string | null;
  effect: string;
  status: string;
  retired: boolean;
  replaces_rule_id: string | null;
  created_by_kind: string;
}

describe("0098 old rules and policies become permissions", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase({ suffix: "tool_permissions" });
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  it("converts each old choice to a permission row, drops the old rows, and a second run writes nothing", async () => {
    await t.reset();
    const sql = await readFile(join(MIGRATIONS_DIR, FILE), "utf8");
    const id = () => crypto.randomUUID();
    const org = id(), other = id(), teamA = id(), teamB = id(), fn1 = id(), fn2 = id(), fn3 = id(), fn4 = id(), ghost = id(), person = id(), agentX = id(), agentY = id();
    const appGh = id(), appComposio = id(), appBrowser = id(), appOther = id();
    const gh1 = id(), gh2 = id(), composio = id(), composio2 = id(), browser = id(), otherConn = id(), gone = id();
    const deleteRepo = id(), listRepos = id(), closeIssue = id(), getIssue = id(), createIssue = id(), removeLabel = id(), browserEnd = id(), dropTable = id();
    const rule = {
      allowOne: id(), allowSame: id(), allowConnection: id(), allowApplication: id(), allowComposio: id(), allowGhostTeam: id(), allowGoneConnection: id(), allowOverPerson: id(),
      allowNoTool: id(), allowExecute: id(), allowProposed: id(), guardrail: id(), personDelete: id(), proposedDelete: id(), droppedFn3: id(), droppedFn4: id(),
    };
    const policy = { askTool: id(), allowEntry: id(), blockConnection: id(), allowConnection: id(), agent: id(), risk: id(), rate: id(), trust: id(), trustExecute: id(), trustManager: id(), blockExecute: id(), trustNoFunction: id() };

    await t.sql.begin(async (tx) => {
      // The foreign keys are off. The migration must check each team and each connection itself.
      await tx.unsafe("set local session_replication_role = replica");
      for (const [fn, team, slug] of [[fn1, teamA, "one"], [fn2, teamA, "two"], [fn3, teamB, "three"], [fn4, teamB, "four"]] as const) {
        await tx.unsafe(`insert into hindsight_os.business_functions (id, company_id, team_id, name, slug) values ('${fn}', '${org}', '${team}', 'Site', '${slug}')`);
      }
      await tx.unsafe(`insert into hindsight_os.agents (id, company_id, slug, name, title, avatar_seed, business_function_id) values ('${agentX}', '${org}', 'x', 'X', 'Writer', 'x', '${fn2}')`);
      await tx.unsafe(`update hindsight_os.business_functions set lead_agent_id = '${agentX}' where id = '${fn3}'`);
      // An agent on a team with two functions, with no function of its own and none it leads.
      await tx.unsafe(`insert into hindsight_os.agents (id, company_id, slug, name, title, avatar_seed, team_id) values ('${agentY}', '${org}', 'y', 'Y', 'Helper', 'y', '${teamB}')`);
      for (const [app, company, key] of [[appGh, org, "github"], [appComposio, org, "composio"], [appBrowser, org, "hindsight_browser"], [appOther, other, "github"]] as const) {
        await tx.unsafe(`insert into hindsight_os.tool_applications (id, company_id, key, name, type) values ('${app}', '${company}', '${key}', '${key}', 'mcp_http')`);
      }
      for (const [conn, company, app, name, config] of [
        [gh1, org, appGh, "GitHub one", "{}"],
        [gh2, org, appGh, "GitHub two", "{}"],
        [composio, org, appComposio, "Composio", "{}"],
        [composio2, org, appComposio, "Composio two", "{}"],
        [browser, org, appBrowser, "Hindsight Browser", `{"url":"hindsight://browser"}`],
        [otherConn, other, appOther, "GitHub", "{}"],
      ] as const) {
        await tx.unsafe(`insert into hindsight_os.tool_connections (id, company_id, application_id, name, transport, config) values ('${conn}', '${company}', '${app}', '${name}', 'mcp_http', '${config}')`);
      }
      for (const [entry, company, conn, toolName, risk, status] of [
        [deleteRepo, org, gh1, "delete_repo", "destructive", "active"],
        [listRepos, org, gh1, "list_repos", "read", "active"],
        [closeIssue, org, gh1, "close_issue", "write", "active"],
        [getIssue, org, gh1, "get_issue", "read", "active"],
        [createIssue, org, gh1, "create_issue", "write", "active"],
        [removeLabel, org, gh2, "remove_label", "destructive", "removed"],
        [browserEnd, org, browser, "browser_end", "destructive", "active"],
        [dropTable, other, otherConn, "drop_table", "destructive", "active"],
      ] as const) {
        await tx.unsafe(`insert into hindsight_os.tool_catalog_entries (id, company_id, connection_id, name, tool_name, risk_level, status, version_hash) values ('${entry}', '${company}', '${conn}', '${entry}', '${toolName}', '${risk}', '${status}', 'h')`);
      }

      const aRule = (ruleId: string, fn: string | null, values: { act?: string; effect?: string; tool?: object; source?: string; status?: string; by?: string }) =>
        tx.unsafe(
          `insert into hindsight_os.rules (id, company_id, business_function_id, text, act, effect, tool, source, status, created_by_kind, created_by_id) values ('${ruleId}', '${org}', ${fn ? `'${fn}'` : "null"}, 'A rule.', ${values.act ? `'${values.act}'` : "null"}, '${values.effect ?? "allow"}', ${values.tool ? `'${JSON.stringify(values.tool)}'` : "null"}, '${values.source ?? "person"}', '${values.status ?? "active"}', 'user', '${values.by ?? person}')`,
        );
      // Allow rules.
      await aRule(rule.allowOne, fn1, { tool: { applicationKey: "github", connectionId: gh1, toolName: "create_issue" } });
      // A second rule for the same tool maps to the same row.
      await aRule(rule.allowSame, fn1, { tool: { applicationKey: "github", connectionId: gh1, toolName: "create_issue" } });
      await aRule(rule.allowConnection, fn1, { tool: { applicationKey: "github", connectionId: gh2, toolName: null } });
      await aRule(rule.allowApplication, null, { tool: { applicationKey: "github", connectionId: null, toolName: "list_repos" } });
      await aRule(rule.allowComposio, fn2, { tool: { applicationKey: "composio", connectionId: composio, toolName: "github_create_issue" } });
      await aRule(rule.allowGhostTeam, ghost, { tool: { applicationKey: "github", connectionId: gh1, toolName: "create_issue" } });
      await aRule(rule.allowGoneConnection, fn1, { tool: { applicationKey: "github", connectionId: gone, toolName: "create_issue" } });
      await aRule(rule.allowOverPerson, fn4, { tool: { applicationKey: "github", connectionId: gh1, toolName: "list_repos" } });
      await aRule(rule.allowNoTool, fn1, {});
      // An allow rule on the execute meta-tool, in lower case.
      await aRule(rule.allowExecute, fn1, { tool: { applicationKey: "composio", connectionId: composio, toolName: "composio_execute_tool" } });
      await aRule(rule.allowProposed, fn1, { tool: { applicationKey: "github", connectionId: gh1, toolName: "get_issue" }, source: "proposed", status: "proposed" });
      // Delete rules.
      await aRule(rule.guardrail, fn2, { act: "delete_outside", effect: "hold", source: "guardrail" });
      await aRule(rule.personDelete, fn3, { act: "delete_outside", effect: "hold", source: "person" });
      // An agent's proposal of a delete rule asks nothing, and it is dropped too.
      await aRule(rule.proposedDelete, fn1, { act: "delete_outside", effect: "hold", source: "proposed", status: "proposed", by: agentX });
      await aRule(rule.droppedFn3, fn3, { act: "delete_outside", effect: "hold", source: "guardrail", status: "dropped" });
      await aRule(rule.droppedFn4, fn4, { act: "delete_outside", effect: "hold", source: "guardrail", status: "dropped" });

      const aPolicy = (policyId: string, type: string, selector: object, config: object = {}) =>
        tx.unsafe(`insert into hindsight_os.tool_policies (id, company_id, name, policy_type, selector, config) values ('${policyId}', '${org}', '${policyId}', '${type}', '${JSON.stringify(selector)}', '${JSON.stringify(config)}')`);
      // Two policies for the same tool: Ask me first wins over Allow.
      await aPolicy(policy.askTool, "require_approval", { connectionId: gh1, toolName: "close_issue" });
      await aPolicy(policy.allowEntry, "allow", { catalogEntryId: closeIssue });
      // Two policies for the same connection: Off wins over Allow.
      await aPolicy(policy.blockConnection, "block", { connectionId: gh2 });
      await aPolicy(policy.allowConnection, "allow", { connectionId: gh2 });
      // Each of these stays a limit.
      await aPolicy(policy.agent, "require_approval", { connectionId: gh1, agentId: agentX });
      await aPolicy(policy.risk, "block", { riskLevel: "destructive" });
      await aPolicy(policy.rate, "rate_limit", { connectionId: gh1 }, { limit: 5, windowKind: "hour", scope: "agent" });
      await aPolicy(policy.trust, "trust_rule", { agentId: agentX, connectionId: gh1, toolName: "get_issue" }, { versionHash: "h" });
      // Before A4, a trust rule on the execute meta-tool passed the policy check. Guardrail 3 still held each
      // destructive slug. So it writes no row, and each slug keeps its default.
      await aPolicy(policy.trustExecute, "trust_rule", { agentId: agentX, connectionId: composio, toolName: "COMPOSIO_MULTI_EXECUTE_TOOL" }, { versionHash: "h" });
      // The person also trusted the agent with the connection manager. That choice wins over the manager's default.
      await aPolicy(policy.trustManager, "trust_rule", { agentId: agentX, connectionId: composio, toolName: "COMPOSIO_MANAGE_CONNECTIONS" }, { versionHash: "h" });
      // A block on the execute meta-tool still refuses each execute call through the policy. It writes no row.
      await aPolicy(policy.blockExecute, "block", { connectionId: composio2, toolName: "COMPOSIO_MULTI_EXECUTE_TOOL" });
      // A trust rule of an agent with no function writes no row. A row for its group would allow other agents too.
      await aPolicy(policy.trustNoFunction, "trust_rule", { agentId: agentY, connectionId: gh1, toolName: "create_issue" }, { versionHash: "h" });

      // A row the person set already stays as it is.
      await tx.unsafe(`insert into hindsight_os.tool_permissions (id, company_id, business_function_id, connection_id, tool_name, permission, set_by_kind, set_by_id) values (gen_random_uuid(), '${org}', '${fn4}', '${gh1}', 'list_repos', 'off', 'person', '${person}')`);

      for (const statement of sql.split("--> statement-breakpoint")) await tx.unsafe(statement);
      const permissions = () =>
        tx.unsafe<PermissionRow[]>(
          `select business_function_id, connection_id, tool_name, permission::text, set_by_kind from hindsight_os.tool_permissions where company_id in ('${org}', '${other}') order by connection_id, tool_name, business_function_id nulls first`,
        );
      const rules = () =>
        tx.unsafe<RuleRow[]>(`select id, act::text, effect::text, status::text, retired_at is not null as retired, replaces_rule_id, created_by_kind::text from hindsight_os.rules where company_id = '${org}'`);
      const policies = () => tx.unsafe<{ id: string; enabled: boolean; policy_type: string }[]>(`select id, enabled, policy_type::text from hindsight_os.tool_policies where company_id = '${org}'`);
      const first = { permissions: await permissions(), rules: await rules(), policies: await policies() };

      const row = (fn: string | null, conn: string, tool: string, permission: string, by = "migration"): PermissionRow => ({ business_function_id: fn, connection_id: conn, tool_name: tool, permission, set_by_kind: by });
      const sort = (rows: PermissionRow[]) => [...rows].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      expect(sort(first.permissions)).toEqual(
        sort([
          // An allow rule becomes Allow for its team. The two rules for one tool give one row.
          row(fn1, gh1, "create_issue", "allow"),
          // An allow rule with no tool name becomes Allow on every tool of the connection.
          row(fn1, gh2, "*", "allow"),
          // An allow rule with no connection becomes Allow on each connection of the application.
          row(null, gh1, "list_repos", "allow"),
          row(null, gh2, "list_repos", "allow"),
          // A Composio slug is upper case, as the call path reads it.
          row(fn2, composio, "GITHUB_CREATE_ISSUE", "allow"),
          // A choice about the execute meta-tool writes no row, and no * row. A trust rule on the connection manager
          // is a choice about that tool.
          row(fn2, composio, "COMPOSIO_MANAGE_CONNECTIONS", "allow"),
          row(fn3, composio, "COMPOSIO_MANAGE_CONNECTIONS", "allow"),
          // The person's own row is not changed by the allow rule.
          row(fn4, gh1, "list_repos", "off", "person"),
          // Two policies for one tool: the strictest wins.
          row(null, gh1, "close_issue", "ask"),
          row(null, gh2, "*", "off"),
          // A trust rule becomes Allow for each team of its agent: the team it is in and the team it leads.
          row(fn2, gh1, "get_issue", "allow"),
          row(fn3, gh1, "get_issue", "allow"),
          // The person's delete rule asks first on each destructive tool. The dropped guardrail of the same team
          // would allow it, and Ask me first is stricter.
          row(fn3, gh1, "delete_repo", "ask"),
          // A team that dropped the delete guardrail gets Allow on each destructive tool, and on no other tool.
          row(fn4, gh1, "delete_repo", "allow"),
        ]),
      );

      const byId = new Map(first.rules.map((r) => [r.id, r]));
      const replacementOf = (ruleId: string) => first.rules.filter((r) => r.replaces_rule_id === ruleId);
      for (const ruleId of [rule.allowOne, rule.allowSame, rule.allowConnection, rule.allowApplication, rule.allowComposio, rule.allowGhostTeam, rule.allowGoneConnection, rule.allowOverPerson, rule.allowExecute]) {
        expect(byId.get(ruleId), ruleId).toMatchObject({ status: "active", retired: true });
        expect(replacementOf(ruleId), ruleId).toEqual([expect.objectContaining({ effect: "allow", status: "dropped", retired: false, created_by_kind: "system" })]);
      }
      for (const ruleId of [rule.guardrail, rule.personDelete, rule.proposedDelete]) {
        expect(byId.get(ruleId), ruleId).toMatchObject({ retired: true });
        expect(replacementOf(ruleId), ruleId).toEqual([expect.objectContaining({ act: "delete_outside", status: "dropped", retired: false, created_by_kind: "system" })]);
      }
      // An allow rule with no tool, a proposal and an earlier drop do not change.
      for (const ruleId of [rule.allowNoTool, rule.allowProposed, rule.droppedFn3, rule.droppedFn4]) {
        expect(byId.get(ruleId)!.retired, ruleId).toBe(false);
        expect(replacementOf(ruleId), ruleId).toEqual([]);
      }

      // An allow policy, a converted ask and a trust rule stay on and keep their type, because they give reach. The call
      // path reads the row of the tool, so the person can change it. Only a converted block is turned off.
      const state = Object.fromEntries(first.policies.map((p) => [p.id, `${p.policy_type}:${p.enabled ? "on" : "off"}`]));
      expect(state).toEqual({
        [policy.askTool]: "require_approval:on",
        [policy.allowEntry]: "allow:on",
        [policy.blockConnection]: "block:off",
        [policy.allowConnection]: "allow:on",
        [policy.agent]: "require_approval:on",
        [policy.risk]: "block:on",
        [policy.rate]: "rate_limit:on",
        [policy.trust]: "trust_rule:on",
        [policy.trustExecute]: "trust_rule:on",
        [policy.trustManager]: "trust_rule:on",
        [policy.blockExecute]: "block:on",
        [policy.trustNoFunction]: "trust_rule:on",
      });

      // A second run writes nothing new.
      for (const statement of sql.split("--> statement-breakpoint")) await tx.unsafe(statement);
      expect(sort(await permissions())).toEqual(sort(first.permissions));
      expect((await rules()).length).toBe(first.rules.length);
      expect(await policies()).toEqual(expect.arrayContaining(first.policies));

      for (const table of ["tool_permissions", "tool_policies", "rules", "tool_catalog_entries", "tool_connections", "tool_applications", "agents", "business_functions"]) {
        await tx.unsafe(`delete from hindsight_os.${table} where company_id in ('${org}', '${other}')`);
      }
    });
  });
});

describe("0099 a Composio Allow-all row from an old rule goes back to the defaults", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase({ suffix: "composio_allow_all" });
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  it("deletes only the \"*\" Allow rows that 0098 wrote on a Composio connection", async () => {
    await t.reset();
    const sql = await readFile(join(MIGRATIONS_DIR, "0099_composio_allow_all_from_rules.sql"), "utf8");
    const id = () => crypto.randomUUID();
    const org = id(), fn1 = id(), fn2 = id(), appComposio = id(), appGh = id(), composio = id(), gh = id(), person = id();
    await t.sql.begin(async (tx) => {
      await tx.unsafe("set local session_replication_role = replica");
      for (const [app, key] of [[appComposio, "composio"], [appGh, "github"]] as const) {
        await tx.unsafe(`insert into hindsight_os.tool_applications (id, company_id, key, name, type) values ('${app}', '${org}', '${key}', '${key}', 'mcp_http')`);
      }
      for (const [conn, app] of [[composio, appComposio], [gh, appGh]] as const) {
        await tx.unsafe(`insert into hindsight_os.tool_connections (id, company_id, application_id, name, transport, config) values ('${conn}', '${org}', '${app}', '${conn}', 'mcp_http', '{}')`);
      }
      const aRow = (fn: string, conn: string, toolName: string, permission: string, kind: string) =>
        tx.unsafe(`insert into hindsight_os.tool_permissions (id, company_id, business_function_id, connection_id, tool_name, permission, set_by_kind, set_by_id) values (gen_random_uuid(), '${org}', '${fn}', '${conn}', '${toolName}', '${permission}', '${kind}', ${kind === "person" ? `'${person}'` : "null"})`);
      // Deleted: a "*" Allow that 0098 wrote on Composio. It let each delete, spend and publish slug run unasked.
      await aRow(fn1, composio, "*", "allow", "migration");
      // Kept: the person's own choice, a slug row, an Ask me first, and a "*" row on another application.
      await aRow(fn2, composio, "*", "allow", "person");
      await aRow(fn1, composio, "COMPOSIO_REMOTE_BASH_TOOL", "allow", "migration");
      await aRow(crypto.randomUUID(), composio, "*", "ask", "migration");
      await aRow(fn1, gh, "*", "allow", "migration");

      const rows = () =>
        tx.unsafe<{ business_function_id: string; connection_id: string; tool_name: string; permission: string; set_by_kind: string }[]>(
          `select business_function_id, connection_id, tool_name, permission::text, set_by_kind from hindsight_os.tool_permissions where company_id = '${org}' order by connection_id, tool_name, business_function_id`,
        );
      const before = await rows();
      for (const statement of sql.split("--> statement-breakpoint")) await tx.unsafe(statement);
      const after = await rows();
      expect(after).toEqual(before.filter((r) => !(r.connection_id === composio && r.tool_name === "*" && r.permission === "allow" && r.set_by_kind === "migration")));
      expect(after).toHaveLength(4);

      // A second run deletes nothing more.
      for (const statement of sql.split("--> statement-breakpoint")) await tx.unsafe(statement);
      expect(await rows()).toEqual(after);

      for (const table of ["tool_permissions", "tool_connections", "tool_applications"]) await tx.unsafe(`delete from hindsight_os.${table} where company_id = '${org}'`);
    });
  });
});

describe("0111 an Ask me first row from an old rule goes back to the default", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase({ suffix: "ask_off_from_rules" });
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  it("deletes only the Ask me first rows that a migration wrote, and keeps an Off row from a block policy", async () => {
    await t.reset();
    const sql = await readFile(join(MIGRATIONS_DIR, "0111_tool_permissions_ask_from_rules.sql"), "utf8");
    const id = () => crypto.randomUUID();
    const org = id(), fn1 = id(), fn2 = id(), appComposio = id(), composio = id(), person = id();
    await t.sql.begin(async (tx) => {
      await tx.unsafe("set local session_replication_role = replica");
      await tx.unsafe(`insert into hindsight_os.tool_applications (id, company_id, key, name, type) values ('${appComposio}', '${org}', 'composio', 'composio', 'mcp_http')`);
      await tx.unsafe(`insert into hindsight_os.tool_connections (id, company_id, application_id, name, transport, config) values ('${composio}', '${org}', '${appComposio}', 'Composio', 'mcp_http', '{}')`);
      const aRow = (fn: string, toolName: string, permission: string, kind: string) =>
        tx.unsafe(`insert into hindsight_os.tool_permissions (id, company_id, business_function_id, connection_id, tool_name, permission, set_by_kind, set_by_id) values (gen_random_uuid(), '${org}', '${fn}', '${composio}', '${toolName}', '${permission}', '${kind}', ${kind === "person" ? `'${person}'` : "null"})`);
      // Deleted: the Ask me first rows that 0098 wrote.
      await aRow(fn1, "COMPOSIO_REMOTE_BASH_TOOL", "ask", "migration");
      await aRow(fn1, "COMPOSIO_REMOTE_WORKBENCH", "ask", "migration");
      // Kept: an Allow row and an Off row that 0098 wrote, and each row that a person set.
      await aRow(fn1, "GITHUB_DELETE_REPO", "off", "migration");
      await aRow(fn1, "GITHUB_LIST_REPOS", "allow", "migration");
      await aRow(fn2, "COMPOSIO_REMOTE_BASH_TOOL", "ask", "person");
      await aRow(fn2, "COMPOSIO_REMOTE_WORKBENCH", "off", "person");

      const rows = () =>
        tx.unsafe<{ business_function_id: string; tool_name: string; permission: string; set_by_kind: string }[]>(
          `select business_function_id, tool_name, permission::text, set_by_kind from hindsight_os.tool_permissions where company_id = '${org}' order by business_function_id, tool_name`,
        );
      const before = await rows();
      for (const statement of sql.split("--> statement-breakpoint")) await tx.unsafe(statement);
      const after = await rows();
      expect(after).toEqual(before.filter((r) => !(r.set_by_kind === "migration" && r.permission === "ask")));
      expect(after).toHaveLength(4);

      // A second run deletes nothing more.
      for (const statement of sql.split("--> statement-breakpoint")) await tx.unsafe(statement);
      expect(await rows()).toEqual(after);

      for (const table of ["tool_permissions", "tool_connections", "tool_applications"]) await tx.unsafe(`delete from hindsight_os.${table} where company_id = '${org}'`);
    });
  });
});
