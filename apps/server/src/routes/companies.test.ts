import { hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

const UNKNOWN = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const acme = { name: "Acme Video", slug: "acme-video", mission: "Ship one great video a week" };

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

async function create(body: Record<string, unknown> = acme) {
  const res = await ctx.request("POST", "/api/v1/companies", body);
  return { res, body: await res.json() };
}

describe("agent keys on the company routes", () => {
  it("cannot list, create, resolve by slug, edit, or delete companies (401), but can read their own company", async () => {
    const { body: company } = await create();
    const agent = await hireAgent(ctx, company.id, { name: "Writer", title: "Writer" });
    const asAgent = { authorization: `Bearer ${agent.apiKey.token}` };
    for (const [method, path, payload] of [
      ["GET", "/api/v1/companies", undefined],
      ["POST", "/api/v1/companies", { name: "Other", slug: "other" }],
      ["PATCH", `/api/v1/companies/${company.id}`, { mission: "Take over" }],
      ["DELETE", `/api/v1/companies/${company.id}`, undefined],
    ] as const) {
      const res = await ctx.request(method, path, payload, asAgent);
      expect(res.status, `${method} ${path}`).toBe(401);
      expect((await res.json()).error.code).toBe("unauthorized");
    }
    // by-slug sits under the company guard, whose `by-slug` segment is never the agent's company: refused there first (403), and by the route's requireUser behind it.
    expect((await ctx.request("GET", `/api/v1/companies/by-slug/${acme.slug}`, undefined, asAgent)).status).toBe(403);
    expect((await ctx.request("GET", `/api/v1/companies/${company.id}`, undefined, asAgent)).status).toBe(200);
    expect((await ctx.request("GET", `/api/v1/companies/${company.id}`)).status).toBe(200);
  });
});

describe("POST /api/v1/companies", () => {
  it("provisions the bank, derives the task key, inserts the row, and makes the operator its owner", async () => {
    const { res, body } = await create();
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      slug: "acme-video",
      name: "Acme Video",
      mission: acme.mission,
      description: "",
      taskKey: "ACMEVI",
      nextTaskNumber: 1,
      hindsightBankId: "hos-acme-video",
      settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } },
    });
    expect(ctx.hindsight.banks.get("hos-acme-video")).toMatchObject({
      reflectMission: acme.mission,
      disposition: { skepticism: 3, literalism: 3, empathy: 3 },
    });
    const me = await (await ctx.request("GET", "/api/v1/me")).json();
    expect(me.memberships).toEqual([{ companyId: body.id, companySlug: "acme-video", companyName: "Acme Video", role: "owner" }]);
  });

  it("accepts an explicit task key and disposition", async () => {
    const { res, body } = await create({ ...acme, taskKey: "ACM", settings: { disposition: { skepticism: 5, literalism: 1, empathy: 2 } } });
    expect(res.status).toBe(201);
    expect(body.taskKey).toBe("ACM");
    expect(ctx.hindsight.banks.get("hos-acme-video")?.disposition).toEqual({ skepticism: 5, literalism: 1, empathy: 2 });
  });

  it("rejects a duplicate slug with 409 and does not touch Hindsight again", async () => {
    await create();
    const { res, body } = await create();
    expect(res.status).toBe(409);
    expect(body.error.code).toBe("conflict");
    expect(body.error.details.field).toBe("slug");
    expect(ctx.hindsight.calls.filter((c) => c.operation === "ensureBank")).toHaveLength(1);
  });

  it("rejects invalid input with 400 and field details", async () => {
    const { res, body } = await create({ name: "", slug: "Acme" });
    expect(res.status).toBe(400);
    expect(body.error.code).toBe("validation_failed");
    expect(body.error.details.fields.map((f: { path: string }) => f.path).sort()).toEqual(["name", "slug"]);
  });

  it("fails with 502 hindsight_unavailable and creates no row when Hindsight is unreachable", async () => {
    ctx.hindsight.setUnreachable("connect ECONNREFUSED 127.0.0.1:8888");
    const { res, body } = await create();
    expect(res.status).toBe(502);
    expect(body.error.code).toBe("hindsight_unavailable");
    expect(body.error.details).toEqual({ operation: "ensureBank", bankId: "hos-acme-video" });
    expect((await ctx.request("GET", "/api/v1/companies/by-slug/acme-video")).status).toBe(404);
    expect((await (await ctx.request("GET", "/api/v1/companies")).json()).items).toEqual([]);
  });
});

describe("GET /api/v1/companies", () => {
  it("lists the current user's companies by name", async () => {
    await create({ name: "Zed", slug: "zed" });
    await create({ name: "Acme", slug: "acme" });
    const body = await (await ctx.request("GET", "/api/v1/companies")).json();
    expect(body.items.map((c: { slug: string }) => c.slug)).toEqual(["acme", "zed"]);
  });
});

describe("GET /api/v1/companies/{id} and by-slug", () => {
  it("returns the company by id and by slug", async () => {
    const { body: created } = await create();
    const byId = await ctx.request("GET", `/api/v1/companies/${created.id}`);
    expect(byId.status).toBe(200);
    expect(await byId.json()).toEqual(created);
    const bySlug = await ctx.request("GET", "/api/v1/companies/by-slug/acme-video");
    expect(bySlug.status).toBe(200);
    expect(await bySlug.json()).toEqual(created);
  });

  it("returns 404 for an unknown id or slug and 400 for a malformed id", async () => {
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN}`)).status).toBe(404);
    expect((await ctx.request("GET", "/api/v1/companies/by-slug/nope")).status).toBe(404);
    const malformed = await ctx.request("GET", "/api/v1/companies/not-a-uuid");
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error.code).toBe("validation_failed");
  });
});

describe("PATCH /api/v1/companies/{id}", () => {
  it("updates fields and resyncs the bank when the mission or disposition changes", async () => {
    const { body: created } = await create();
    const res = await ctx.request("PATCH", `/api/v1/companies/${created.id}`, {
      mission: "Ship two videos a week",
      settings: { disposition: { skepticism: 4, literalism: 3, empathy: 3 } },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mission).toBe("Ship two videos a week");
    expect(body.settings.disposition.skepticism).toBe(4);
    expect(new Date(body.updatedAt).getTime()).toBeGreaterThanOrEqual(new Date(created.updatedAt).getTime());
    expect(ctx.hindsight.banks.get("hos-acme-video")).toMatchObject({
      reflectMission: "Ship two videos a week",
      disposition: { skepticism: 4, literalism: 3, empathy: 3 },
    });
    expect(ctx.hindsight.calls.filter((c) => c.operation === "ensureBank")).toHaveLength(2);
  });

  it("stamps updated_at from the database clock, so it never moves backwards", async () => {
    // The insert takes updated_at from the column default (the database clock). An update that
    // stamped it from this process would disagree whenever the two clocks differ, and the column
    // would move backwards; both writes must come from the same clock.
    const { body: created } = await create();
    const before = new Date((await ctx.sql<{ at: string }[]>`select now() as at`)[0]!.at).getTime();
    const res = await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { name: "Acme Studios" });
    const after = new Date((await ctx.sql<{ at: string }[]>`select now() as at`)[0]!.at).getTime();
    expect(res.status).toBe(200);
    const updatedAt = new Date((await res.json()).updatedAt).getTime();
    expect(updatedAt).toBeGreaterThanOrEqual(new Date(created.createdAt).getTime());
    expect(updatedAt).toBeGreaterThanOrEqual(before);
    expect(updatedAt).toBeLessThanOrEqual(after);
  });

  it("does not call Hindsight for a name or description change", async () => {
    const { body: created } = await create();
    const res = await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { name: "Acme Studios", description: "Video" });
    expect(res.status).toBe(200);
    expect((await res.json()).name).toBe("Acme Studios");
    expect(ctx.hindsight.calls.filter((c) => c.operation === "ensureBank")).toHaveLength(1);
  });

  it("rejects an empty patch, an immutable field, and an unknown company", async () => {
    const { body: created } = await create();
    expect((await ctx.request("PATCH", `/api/v1/companies/${created.id}`, {})).status).toBe(400);
    expect((await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { slug: "other" })).status).toBe(400);
    expect((await ctx.request("PATCH", `/api/v1/companies/${UNKNOWN}`, { name: "x" })).status).toBe(404);
  });

  it("leaves the row unchanged when the resync fails", async () => {
    const { body: created } = await create();
    ctx.hindsight.setUnreachable("timeout");
    const res = await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { mission: "new" });
    expect(res.status).toBe(502);
    ctx.hindsight.setUnreachable(null);
    expect((await (await ctx.request("GET", `/api/v1/companies/${created.id}`)).json()).mission).toBe(acme.mission);
  });
});

describe("DELETE /api/v1/companies/{id}", () => {
  it("deletes the company and keeps the bank by default", async () => {
    const { body: created } = await create();
    const res = await ctx.request("DELETE", `/api/v1/companies/${created.id}`);
    expect(res.status).toBe(204);
    expect((await ctx.request("GET", `/api/v1/companies/${created.id}`)).status).toBe(404);
    expect(ctx.hindsight.banks.has("hos-acme-video")).toBe(true);
    expect((await (await ctx.request("GET", "/api/v1/me")).json()).memberships).toEqual([]);
  });

  it("deletes the bank too when deleteBank=true", async () => {
    const { body: created } = await create();
    expect((await ctx.request("DELETE", `/api/v1/companies/${created.id}?deleteBank=true`)).status).toBe(204);
    expect(ctx.hindsight.banks.has("hos-acme-video")).toBe(false);
  });

  it("keeps the company when the bank delete fails, and 404s for an unknown id", async () => {
    const { body: created } = await create();
    ctx.hindsight.setUnreachable("down");
    expect((await ctx.request("DELETE", `/api/v1/companies/${created.id}?deleteBank=true`)).status).toBe(502);
    ctx.hindsight.setUnreachable(null);
    expect((await ctx.request("GET", `/api/v1/companies/${created.id}`)).status).toBe(200);
    expect((await ctx.request("DELETE", `/api/v1/companies/${UNKNOWN}`)).status).toBe(404);
  });
});

describe("GET /api/v1/companies/{companyId}/memory", () => {
  it("returns bank stats and the mental-model count", async () => {
    const { body: created } = await create();
    ctx.hindsight.addDocument("hos-acme-video", ["company"]);
    ctx.hindsight.setMentalModels("hos-acme-video", 2);
    const res = await ctx.request("GET", `/api/v1/companies/${created.id}/memory`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      bankId: "hos-acme-video",
      memories: 0,
      documents: 1,
      observations: 0,
      mentalModels: 2,
      lastMemoryWriteAt: null,
      lastConsolidatedAt: null,
      pendingOperations: 0,
      failedOperations: 0,
    });
  });

  it("maps a Hindsight failure to 502 and an unknown company to 404", async () => {
    const { body: created } = await create();
    ctx.hindsight.setUnreachable("down");
    const res = await ctx.request("GET", `/api/v1/companies/${created.id}/memory`);
    expect(res.status).toBe(502);
    expect((await res.json()).error.details.operation).toMatch(/getBankStats|countMentalModels/);
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN}/memory`)).status).toBe(404);
  });

  it("adds the Hindsight link when HOS_HINDSIGHT_UI_URL is configured", async () => {
    const linked = await createTestContext({ hindsightUiUrl: "http://localhost:3001/" });
    try {
      const res = await linked.request("POST", "/api/v1/companies", acme);
      const created = await res.json();
      const memory = await (await linked.request("GET", `/api/v1/companies/${created.id}/memory`)).json();
      expect(memory.hindsightUrl).toBe("http://localhost:3001/banks/hos-acme-video");
    } finally {
      await linked.close();
    }
  });
});
