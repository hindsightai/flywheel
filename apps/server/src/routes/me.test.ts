import { users } from "@hindsight-os/db";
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
