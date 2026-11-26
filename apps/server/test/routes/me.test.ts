import { users } from "@hindsight-os/db";
import { createCompany, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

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
    expect(body.user.displayName).toBe("Boss");
    expect(body.memberships).toEqual([]);
  });

  it("refuses an agent key: the operator's view is not on the agent allowlist", async () => {
    const company = await createCompany(ctx);
    const agent = await hireAgent(ctx, company.id, { name: "Writer", title: "Writer" });
    const res = await ctx.request("GET", "/api/v1/me", undefined, { authorization: `Bearer ${agent.apiKey.token}` });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "operator_only", message: "GET /api/v1/me is the operator's: an agent key cannot call it." } });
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

describe("renaming the Boss", () => {
  it("renames the person on every read the screens make, because each read takes the row", async () => {
    const company = await createCompany(ctx);
    const task = await (await ctx.request("POST", `/api/v1/companies/${company.id}/tasks`, { title: "Pick a name", assignee: { kind: "user", id: ctx.operator.id } })).json();
    const renamed = await ctx.request("PATCH", "/api/v1/me/profile", { displayName: "Chris" });
    expect(renamed.status).toBe(200);
    expect((await renamed.json()).displayName).toBe("Chris");

    expect((await (await ctx.request("GET", "/api/v1/me")).json()).user.displayName).toBe("Chris");
    expect((await (await ctx.request("GET", "/api/v1/me/profile")).json()).displayName).toBe("Chris");
    const directory = await (await ctx.request("GET", `/api/v1/companies/${company.id}/user-directory`)).json();
    expect(directory.items).toEqual([expect.objectContaining({ userId: ctx.operator.id, displayName: "Chris", role: "owner" })]);
    const profile = await (await ctx.request("GET", `/api/v1/companies/${company.id}/users/${ctx.operator.slug}/profile`)).json();
    expect(profile.displayName).toBe("Chris");
    // The task keeps the row id, so it names the person by the new name with no write of its own.
    const read = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json();
    expect(read.assignee).toEqual({ kind: "user", id: ctx.operator.id });
  });

  it("refuses a handle that another person has", async () => {
    const id = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f99";
    await ctx.db.insert(users).values({ id, slug: "taken", displayName: "Someone", avatarSeed: id });
    expect((await ctx.request("PATCH", "/api/v1/me/profile", { slug: "taken" })).status).toBe(409);
  });
});

describe("GET /api/v1/me memberships", () => {
  it("lists each organization the TENANCY slot shows, with the role it gives", async () => {
    const company = await createCompany(ctx);
    const body = await (await ctx.request("GET", "/api/v1/me")).json();
    expect(body.memberships).toEqual([expect.objectContaining({ companyId: company.id, companySlug: company.slug, role: "owner" })]);
  });
});
