import { MANAGER_MONTHLY_BUDGET_CENTS } from "@hindsight-os/shared";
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
  it("cannot list, create, resolve by slug, edit, or delete companies, but can read their own company", async () => {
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
  it("provisions the bank, derives the task key, inserts the row, and makes the operator its owner", async () => {
    const { res, body } = await create();
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      slug: "acme-video",
      name: "Acme Video",
      mission: acme.mission,
      description: "",
      taskKey: "ACMEVI",
      // A new company hires nobody and opens no task, so ACMEVI-1 is still free.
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

  /** Task 2.7: the organization's mission is a document, so it has revisions and a reason for each change. */
  it("writes the organization's mission as a document, from the mission text", async () => {
    const { body } = await create();
    const docs = await ctx.services.documents.list(body.id, "company", body.id);
    const mission = docs.find((doc) => doc.key === "mission");
    expect(mission).toMatchObject({ ownerKind: "company", ownerId: body.id, key: "mission", title: "The organization's mission" });
    const detail = await ctx.services.documents.get(body.id, mission!.id);
    expect(detail.currentRevision).toMatchObject({ revisionNumber: 1, body: acme.mission });
  });

  it("writes a short template as the organization's mission when the mission text is empty", async () => {
    const { body } = await create({ name: "Blank", slug: "blank" });
    const mission = (await ctx.services.documents.list(body.id, "company", body.id)).find((doc) => doc.key === "mission")!;
    const detail = await ctx.services.documents.get(body.id, mission.id);
    expect(detail.currentRevision.body).toBe("# The organization's mission\n\n## What we are trying to achieve\n");
  });

  /** The bank's reflect mission reads the column. So a change of the document changes the column and the bank. */
  it("keeps the mission column and the bank's reflect mission in step with the document", async () => {
    const { body } = await create();
    const mission = (await ctx.services.documents.list(body.id, "company", body.id)).find((doc) => doc.key === "mission")!;
    const res = await ctx.request("PUT", `/api/v1/companies/${body.id}/documents/${mission.id}`, { body: "Ship two great videos a week" });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    expect((await (await ctx.request("GET", `/api/v1/companies/${body.id}`)).json()).mission).toBe("Ship two great videos a week");
    expect(ctx.hindsight.banks.get("hos-acme-video")?.reflectMission).toBe("Ship two great videos a week");
    const restored = await ctx.request("POST", `/api/v1/companies/${body.id}/documents/${mission.id}/revisions/1/restore`, {});
    expect(restored.status, await restored.clone().text()).toBeLessThan(300);
    expect((await (await ctx.request("GET", `/api/v1/companies/${body.id}`)).json()).mission).toBe(acme.mission);
    expect(ctx.hindsight.banks.get("hos-acme-video")?.reflectMission).toBe(acme.mission);
  });

  it("gives the company a month budget with a hard stop", async () => {
    const { body } = await create();
    const overview = await (await ctx.request("GET", `/api/v1/companies/${body.id}/budgets`)).json();
    expect(overview.policies).toContainEqual(
      expect.objectContaining({ scopeKind: "company", scopeId: body.id, windowKind: "month", amountCents: MANAGER_MONTHLY_BUDGET_CENTS, hardStopEnabled: true }),
    );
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
