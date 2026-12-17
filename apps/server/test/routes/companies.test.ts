import { defaultBankId } from "../../src/slots/defaults";
import { eq } from "drizzle-orm";
import { companies } from "@hindsightai/db";
import { MANAGER_MONTHLY_BUDGET_CENTS, PACING_DEFAULTS } from "@hindsightai/shared";
import { createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

const UNKNOWN = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const acme = { name: "Acme Video", slug: "acme-video" };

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

const aTeam = (companyId: string) => createTeam(ctx, companyId, { name: "Studio", slug: "studio" });

describe("agent keys on the company routes", () => {
  it("cannot list, create, resolve by slug, edit, or delete companies, but can read their own company", async () => {
    const { body: company } = await create();
    const agent = await hireAgent(ctx, company.id, { name: "Writer", title: "Writer" });
    const asAgent = { authorization: `Bearer ${agent.apiKey.token}` };
    for (const [method, path, payload] of [
      ["GET", "/api/v1/companies", undefined],
      ["POST", "/api/v1/companies", { name: "Other", slug: "other" }],
      ["PATCH", `/api/v1/companies/${company.id}`, { name: "Take over" }],
      ["DELETE", `/api/v1/companies/${company.id}`, undefined],
    ] as const) {
      const res = await ctx.request(method, path, payload, asAgent);
      expect(res.status, `${method} ${path}`).toBe(403);
      expect((await res.json()).error.code).toBe("operator_only");
    }
    // by-slug is not on the agent allowlist either (`by-slug` is no uuid), so it is refused ahead of the company guard.
    expect((await ctx.request("GET", `/api/v1/companies/by-slug/${acme.slug}`, undefined, asAgent)).status).toBe(403);
    expect((await ctx.request("GET", `/api/v1/companies/${company.id}`, undefined, asAgent)).status).toBe(200);
    expect((await ctx.request("GET", `/api/v1/companies/${company.id}`)).status).toBe(200);
  });
});

describe("PUT /api/v1/companies/{id}/browser-egress", () => {
  const EGRESS = "http://egress-user:egress-pass@gateway.example.net:3128";
  const put = (companyId: string, proxyUrl: string | null, headers?: Record<string, string>) => ctx.request("PUT", `/api/v1/companies/${companyId}/browser-egress`, { proxyUrl }, headers);

  it("keeps the address in the vault, says only that one is set, refuses what is not a proxy, and clears both", async () => {
    const { body: company } = await create();
    // A company made before any of this existed carries the defaults, filled in on read.
    expect(company.settings.browsers).toEqual({ maxOpen: 2, pricePerMinuteCents: 0, egress: { kind: "none" } });

    const bad = await put(company.id, "ftp://gateway.example.net:21");
    expect(bad.status).toBe(400);
    expect(await ctx.services.secrets.readValue(company.id, "BROWSER_EGRESS_PROXY")).toBeNull();

    const set = await put(company.id, EGRESS);
    expect(set.status, await set.clone().text()).toBe(200);
    const updated = await set.json();
    expect(updated.settings.browsers.egress).toEqual({ kind: "proxy" });
    // The address, with its credentials, is in the vault and in no answer about the company.
    expect(await ctx.services.secrets.readValue(company.id, "BROWSER_EGRESS_PROXY")).toBe(EGRESS);
    for (const answer of [updated, await (await ctx.request("GET", `/api/v1/companies/${company.id}`)).json(), await (await ctx.request("GET", "/api/v1/companies")).json()]) {
      expect(JSON.stringify(answer)).not.toContain("gateway.example.net");
      expect(JSON.stringify(answer)).not.toContain("egress-pass");
    }
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}`)).json()).settings.browsers.egress).toEqual({ kind: "proxy" });
    // A PATCH of the settings cannot flip the kind to proxy by hand: the kind follows the vault, and a PATCH that
    // carries `egress` carries what the page read, so the kind survives the other fields being edited.
    const patched = await ctx.request("PATCH", `/api/v1/companies/${company.id}`, { settings: { ...updated.settings, browsers: { ...updated.settings.browsers, maxOpen: 3 } } });
    expect((await patched.json()).settings.browsers).toEqual({ maxOpen: 3, pricePerMinuteCents: 0, egress: { kind: "proxy" } });

    const cleared = await put(company.id, null);
    expect(cleared.status).toBe(200);
    expect((await cleared.json()).settings.browsers.egress).toEqual({ kind: "none" });
    expect(await ctx.services.secrets.readValue(company.id, "BROWSER_EGRESS_PROXY")).toBeNull();
    // Clearing what is already clear is fine.
    expect((await put(company.id, null)).status).toBe(200);
  });

  it("is the operator's: an agent key is refused, and so is a company the user is not in", async () => {
    const { body: company } = await create();
    const agent = await hireAgent(ctx, company.id, { name: "Writer", title: "Writer" });
    const refused = await put(company.id, EGRESS, { authorization: `Bearer ${agent.apiKey.token}` });
    expect(refused.status).toBe(403);
    expect((await refused.json()).error.code).toBe("operator_only");
    expect(await ctx.services.secrets.readValue(company.id, "BROWSER_EGRESS_PROXY")).toBeNull();
    expect((await put(UNKNOWN, EGRESS)).status).toBe(404);
  });
});

describe("POST /api/v1/companies", () => {
  it("makes no bank, derives the task key, inserts the row, and makes the operator its owner", async () => {
    const { res, body } = await create();
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      slug: "acme-video",
      name: "Acme Video",
      description: "",
      taskKey: "ACMEVI",
      // A new company hires nobody and opens no task, so ACMEVI-1 is still free.
      nextTaskNumber: 1,
      hindsightBankId: null,
      settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } },
    });
    expect(ctx.hindsight.calls).toEqual([]);
    const me = await (await ctx.request("GET", "/api/v1/me")).json();
    expect(me.memberships).toEqual([{ companyId: body.id, companySlug: "acme-video", companyName: "Acme Video", role: "owner" }]);
  });

  it("gives the company a month budget with a hard stop", async () => {
    const { body } = await create();
    const overview = await (await ctx.request("GET", `/api/v1/companies/${body.id}/budgets`)).json();
    expect(overview.policies).toContainEqual(
      expect.objectContaining({ scopeKind: "company", scopeId: body.id, windowKind: "month", amountCents: MANAGER_MONTHLY_BUDGET_CENTS, hardStopEnabled: true }),
    );
  });

  it("accepts an explicit task key and disposition, and a team bank takes the disposition", async () => {
    const { res, body } = await create({ ...acme, taskKey: "ACM", settings: { disposition: { skepticism: 5, literalism: 1, empathy: 2 } } });
    expect(res.status).toBe(201);
    expect(body.taskKey).toBe("ACM");
    const studio = await aTeam(body.id);
    expect(ctx.hindsight.banks.get(defaultBankId("acme-video", "studio", studio.id))?.disposition).toEqual({ skepticism: 5, literalism: 1, empathy: 2 });
  });

  it("rejects a duplicate slug with 409 and does not touch Hindsight", async () => {
    await create();
    const { res, body } = await create();
    expect(res.status).toBe(409);
    expect(body.error.code).toBe("conflict");
    expect(body.error.details.field).toBe("slug");
    expect(ctx.hindsight.calls).toEqual([]);
  });

  it("rejects invalid input with 400 and field details", async () => {
    const { res, body } = await create({ name: "", slug: "Acme" });
    expect(res.status).toBe(400);
    expect(body.error.code).toBe("validation_failed");
    expect(body.error.details.fields.map((f: { path: string }) => f.path).sort()).toEqual(["name", "slug"]);
  });

  it("creates the organization when Hindsight is unreachable, and fails a team create with 502 and no row", async () => {
    ctx.hindsight.setUnreachable("connect ECONNREFUSED 127.0.0.1:8888");
    const { res, body: company } = await create();
    expect(res.status).toBe(201);
    const team = await ctx.request("POST", `/api/v1/companies/${company.id}/teams`, { name: "Studio", slug: "studio" });
    expect(team.status).toBe(502);
    const body = await team.json();
    expect(body.error.code).toBe("hindsight_unavailable");
    expect(body.error.details).toEqual({ operation: "ensureBank", bankId: expect.stringMatching(/^flywheel-acme-video-studio-[A-Za-z0-9_-]{8}$/) });
    ctx.hindsight.setUnreachable(null);
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/teams`)).json()).items).toEqual([]);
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
  it("updates fields and resyncs each team bank when the disposition changes", async () => {
    const { body: created } = await create();
    const studio = await aTeam(created.id);
    const res = await ctx.request("PATCH", `/api/v1/companies/${created.id}`, {
      description: "Ship two videos a week",
      settings: { disposition: { skepticism: 4, literalism: 3, empathy: 3 } },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.description).toBe("Ship two videos a week");
    expect(body.settings.disposition.skepticism).toBe(4);
    expect(new Date(body.updatedAt).getTime()).toBeGreaterThanOrEqual(new Date(created.updatedAt).getTime());
    expect(ctx.hindsight.banks.get(defaultBankId("acme-video", "studio", studio.id))).toMatchObject({ reflectMission: "", disposition: { skepticism: 4, literalism: 3, empathy: 3 } });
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
    await aTeam(created.id);
    const res = await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { name: "Acme Studios", description: "Video" });
    expect(res.status).toBe(200);
    expect((await res.json()).name).toBe("Acme Studios");
    expect(ctx.hindsight.calls.filter((c) => c.operation === "ensureBank")).toHaveLength(1);
  });

  it("sets the organization's pacing for rules with no function, and refuses a setting that belongs to a function", async () => {
    const { body: created } = await create();
    expect(created.pacing).toEqual({ cleanApprovalsBeforeOffer: PACING_DEFAULTS.cleanApprovalsBeforeOffer });
    const res = await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { pacing: { cleanApprovalsBeforeOffer: 8 } });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()).pacing).toEqual({ cleanApprovalsBeforeOffer: 8 });
    expect((await ctx.db.select().from(companies).where(eq(companies.id, created.id)))[0]!.pacing).toEqual({ cleanApprovalsBeforeOffer: 8 });
    expect((await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { pacing: { planAheadDays: 21 } })).status).toBe(400);
    expect((await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { pacing: { cleanApprovalsBeforeOffer: 0 } })).status).toBe(400);
    expect((await ctx.db.select().from(companies).where(eq(companies.id, created.id)))[0]!.pacing).toEqual({ cleanApprovalsBeforeOffer: 8 });
  });

  it("rejects an empty patch, an immutable field, and an unknown company", async () => {
    const { body: created } = await create();
    expect((await ctx.request("PATCH", `/api/v1/companies/${created.id}`, {})).status).toBe(400);
    expect((await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { slug: "other" })).status).toBe(400);
    expect((await ctx.request("PATCH", `/api/v1/companies/${UNKNOWN}`, { name: "x" })).status).toBe(404);
  });

  it("leaves the row unchanged when the resync of a disposition change fails", async () => {
    const { body: created } = await create();
    await aTeam(created.id);
    ctx.hindsight.setUnreachable("timeout");
    const res = await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { name: "New name", settings: { disposition: { skepticism: 5, literalism: 3, empathy: 3 } } });
    expect(res.status).toBe(502);
    ctx.hindsight.setUnreachable(null);
    const after = await (await ctx.request("GET", `/api/v1/companies/${created.id}`)).json();
    expect(after.name).toBe(acme.name);
    expect(after.settings.disposition.skepticism).not.toBe(5);
  });
});

describe("DELETE /api/v1/companies/{id}", () => {
  it("deletes the company and keeps the team banks by default", async () => {
    const { body: created } = await create();
    const studio = await aTeam(created.id);
    const res = await ctx.request("DELETE", `/api/v1/companies/${created.id}`);
    expect(res.status).toBe(204);
    expect((await ctx.request("GET", `/api/v1/companies/${created.id}`)).status).toBe(404);
    expect(ctx.hindsight.banks.has(defaultBankId("acme-video", "studio", studio.id))).toBe(true);
    expect((await (await ctx.request("GET", "/api/v1/me")).json()).memberships).toEqual([]);
  });

  it("deletes every team bank too when deleteBank=true", async () => {
    const { body: created } = await create();
    const studio = await aTeam(created.id);
    const search = await createTeam(ctx, created.id, { name: "Search", slug: "search" });
    expect((await ctx.request("DELETE", `/api/v1/companies/${created.id}?deleteBank=true`)).status).toBe(204);
    expect(ctx.hindsight.banks.has(defaultBankId("acme-video", "studio", studio.id))).toBe(false);
    expect(ctx.hindsight.banks.has(defaultBankId("acme-video", "search", search.id))).toBe(false);
  });

  it("keeps the company when the bank delete fails, and 404s for an unknown id", async () => {
    const { body: created } = await create();
    await aTeam(created.id);
    ctx.hindsight.setUnreachable("down");
    expect((await ctx.request("DELETE", `/api/v1/companies/${created.id}?deleteBank=true`)).status).toBe(502);
    ctx.hindsight.setUnreachable(null);
    expect((await ctx.request("GET", `/api/v1/companies/${created.id}`)).status).toBe(200);
    expect((await ctx.request("DELETE", `/api/v1/companies/${UNKNOWN}`)).status).toBe(404);
  });
});
