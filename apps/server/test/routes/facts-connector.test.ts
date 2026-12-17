import { MeasureDefine } from "@hindsightai/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { aGrantedCatalog, createBusinessFunction, createTeam } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * What proves a number was read through a connector.
 *
 * The agent calls the tool, and the server passes the result on. The server keeps the numbers of that result.
 * When the agent then records a reading, the fact says `connector` only when a recent call through the measure's
 * source returned the value. The agent's body never decides it.
 */
let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({ publicUrl: "https://flywheel.test" }, { databaseSuffix: "factsconnector" });
}, 120_000);
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const TOOL = "search_analytics_query";
const ROWS = { content: [{ type: "text", text: JSON.stringify({ rows: [{ clicks: 594, impressions: 62438, position: 7.7897914731413564 }] }) }] };

async function setUp(connectionName = "Google Search Console") {
  const base = await aGrantedCatalog(ctx, [TOOL], { include: TOOL, connectionName });
  const team = await createTeam(ctx, base.company.id);
  const fn = await createBusinessFunction(ctx, base.company.id, { teamId: team.id, name: "Search", slug: "search" });
  const define = (key: string, name: string) =>
    ctx.services.facts.define(base.company.id, fn.id, MeasureDefine.parse({ key, name, source: "browser", from: "Search Console", origin: "https://search.google.com", readAtClock: "07:00" }));
  const clicks = await define("clicks-from-search", "Clicks from search");
  const position = await define("average-position-in-search", "Average position in search");
  const call = async () => {
    ctx.fakeMcp.answer(TOOL, ROWS);
    const res = await ctx.request("POST", `/api/v1/agents/me/tools/notion__${TOOL}/call`, { arguments: { siteUrl: "https://example.com" } }, base.key);
    expect(((await res.json()) as { status: string }).status).toBe("ok");
  };
  const post = async (measureId: string, value: number) => {
    const res = await ctx.request("POST", `/api/v1/companies/${base.company.id}/facts`, { measureId, value, readAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(), source: "connector" }, base.key);
    expect(res.status).toBe(201);
    return ((await res.json()) as { source: string }).source;
  };
  return { clicks, position, call, post };
}

describe("POST .../facts, after a tool call through the measure's source", () => {
  it("says a connector read it when the tool's result held the value, at the precision the agent wrote", async () => {
    const { clicks, position, call, post } = await setUp();
    await call();
    expect(await post(clicks.id, 594)).toBe("connector");
    expect(await post(position.id, 7.79)).toBe("connector");
  });

  it("says an agent read it when the value is not in the tool's result", async () => {
    const { clicks, call, post } = await setUp();
    await call();
    expect(await post(clicks.id, 600)).toBe("agent");
  });

  it("says an agent read it when the call went through another source", async () => {
    const { clicks, call, post } = await setUp("Notion (team)");
    await call();
    expect(await post(clicks.id, 594)).toBe("agent");
  });

  it("says an agent read it when no tool call came before, whatever the body claims", async () => {
    const { clicks, post } = await setUp();
    expect(await post(clicks.id, 594)).toBe("agent");
  });
});
