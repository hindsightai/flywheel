import { users } from "@hindsight-os/db";
import { createCompany, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

describe("GET /api/v1/me", () => {
  it("returns the seeded operator with no memberships on a fresh database", async () => {
    const res = await ctx.request("GET", "/api/v1/me");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user).toEqual(ctx.operator);
    expect(body.user.displayName).toBe("Operator");
    expect(body.memberships).toEqual([]);
  });

  it("refuses an agent key with 401: the operator's view is not the agent's", async () => {
    const company = await createCompany(ctx);
    const agent = await hireAgent(ctx, company.id, { name: "Writer", title: "Writer" });
    const res = await ctx.request("GET", "/api/v1/me", undefined, { authorization: `Bearer ${agent.apiKey.token}` });
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("unauthorized");
  });

  it("is documented as MeResponse", async () => {
    const doc = await (await ctx.request("GET", "/openapi.json")).json();
    expect(doc.paths["/api/v1/me"].get.responses["200"].content["application/json"].schema).toEqual({
      $ref: "#/components/schemas/MeResponse",
    });
    expect(doc.components.schemas.User).toBeDefined();
  });

  it("maps a missing operator to 500 internal without leaking the reason", async () => {
    await ctx.db.delete(users);
    const res = await ctx.request("GET", "/api/v1/me");
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error.code).toBe("internal");
    expect(JSON.stringify(body)).not.toContain("db:migrate");
  });
});
