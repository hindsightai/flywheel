import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { MIGRATIONS_DIR, newId } from "@hindsightai/db";
import { createCompany, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(); });
afterAll(() => ctx.close());

it("retains the browser connection, team scope, agent exclusions and saved login through the identity change", async () => {
  const company = await createCompany(ctx);
  const team = await createTeam(ctx, company.id, { name: "Procurement", slug: "procurement" });
  const agent = await hireAgent(ctx, company.id, { name: "Buyer", role: "engineer" }) as { id: string };
  const application = newId(), connection = newId(), login = newId();
  const legacy = "hindsightbrowser", current = "flywheelbrowser";
  const migration = await readFile(join(MIGRATIONS_DIR, "0226_flywheel_browser_identity.sql"), "utf8");
  await ctx.sql`insert into flywheel.tool_applications(id,company_id,key,name,type)
    values (${application},${company.id},'flywheel_browser','Flywheel Browser','rest_api')`;
  await ctx.sql`insert into flywheel.tool_connections(id,company_id,application_id,name,transport,config)
    values (${connection},${company.id},${application},'Flywheel Browser','rest_api','{"url":"flywheel://browser"}')`;
  await ctx.sql`insert into flywheel.browser_identities(id,company_id,connection_id,team_id,name,check_url,device,has_state)
    values (${login},${company.id},${connection},${team.id},'Supplier portal','https://example.org','{}',true)`;
  await ctx.sql`insert into flywheel.connector_scopes(company_id,connection_id,scope,identity)
    values (${company.id},${connection},'teams',${legacy})`;
  await ctx.sql`insert into flywheel.connector_scopes(company_id,connection_id,scope,identity,updated_at)
    values (${company.id},${connection},'organization',${current},'2020-01-01')`;
  await ctx.sql`insert into flywheel.connector_scope_teams(company_id,connection_id,team_id,identity)
    values (${company.id},${connection},${team.id},${legacy})`;
  await ctx.sql`insert into flywheel.connector_agent_off(company_id,connection_id,agent_id,identity)
    values (${company.id},${connection},${agent.id},${legacy}), (${company.id},${connection},${agent.id},${current})`;
  await ctx.sql`insert into flywheel.access_requests(id,company_id,account,purpose,identity,connection_id,identity_id,last_check)
    values (${newId()},${company.id},'Supplier','Check orders',${legacy},${connection},${login},
      '{"service":"hindsightbrowser","registeredService":"hindsightbrowser","evidence":"hindsightbrowser"}')`;
  await ctx.sql.begin(async tx => {
    for (const statement of migration.split("--> statement-breakpoint")) await tx.unsafe(statement);
  });
  expect(await ctx.sql`select identity, scope from flywheel.connector_scopes where connection_id=${connection}`).toEqual([{ identity: current, scope: "teams" }]);
  expect(await ctx.sql`select identity, team_id from flywheel.connector_scope_teams where connection_id=${connection}`).toEqual([{ identity: current, team_id: team.id }]);
  expect(await ctx.sql`select identity, agent_id from flywheel.connector_agent_off where connection_id=${connection}`).toEqual([{ identity: current, agent_id: agent.id }]);
  expect(await ctx.sql`select identity, identity_id, last_check from flywheel.access_requests where connection_id=${connection}`).toEqual([{
    identity: current, identity_id: login, last_check: { service: current, registeredService: current, evidence: legacy },
  }]);
  expect(await ctx.sql`select connection_id, team_id, has_state from flywheel.browser_identities where id=${login}`).toEqual([{ connection_id: connection, team_id: team.id, has_state: true }]);
});
