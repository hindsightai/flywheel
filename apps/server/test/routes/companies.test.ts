import { eq } from "drizzle-orm";
import { companies, documentRevisions, newId } from "@hindsight-os/db";
import { HindsightError } from "@hindsight-os/hindsight-client";
import { BANK_RETAIN_MISSION, MANAGER_MONTHLY_BUDGET_CENTS, PACING_DEFAULTS } from "@hindsight-os/shared";
import { createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

const UNKNOWN = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const acme = { name: "Acme Video", slug: "acme-video", mission: "Ship one great video a week" };

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

/** The organization's mission document, with its current revision. */
async function missionDoc(companyId: string) {
  const found = (await ctx.services.documents.list(companyId, "company", companyId)).find((doc) => doc.key === "mission")!;
  return ctx.services.documents.get(companyId, found.id);
}

async function create(body: Record<string, unknown> = acme) {
  const res = await ctx.request("POST", "/api/v1/companies", body);
  return { res, body: await res.json() };
}

/** Part A: the organization keeps no bank. A team of it has the bank `hos-acme-video-studio`. */
const teamBank = "hos-acme-video-studio";
const aTeam = (companyId: string) => createTeam(ctx, companyId, { name: "Studio", slug: "studio" });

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
  it("makes no bank, derives the task key, inserts the row, and makes the operator its owner", async () => {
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
      hindsightBankId: null,
      settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } },
    });
    expect(ctx.hindsight.calls).toEqual([]);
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

  /** The column follows the document. Part A: a team bank's reflect mission is the team's plan, so it stays. */
  it("keeps the mission column in step with the document, and leaves the team bank's reflect mission alone", async () => {
    const { body } = await create();
    await aTeam(body.id);
    const mission = (await ctx.services.documents.list(body.id, "company", body.id)).find((doc) => doc.key === "mission")!;
    const res = await ctx.request("PUT", `/api/v1/companies/${body.id}/documents/${mission.id}`, { body: "Ship two great videos a week" });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    expect((await (await ctx.request("GET", `/api/v1/companies/${body.id}`)).json()).mission).toBe("Ship two great videos a week");
    expect(ctx.hindsight.banks.get(teamBank)?.reflectMission).toBe("");
    const restored = await ctx.request("POST", `/api/v1/companies/${body.id}/documents/${mission.id}/revisions/1/restore`, {});
    expect(restored.status, await restored.clone().text()).toBeLessThan(300);
    expect((await (await ctx.request("GET", `/api/v1/companies/${body.id}`)).json()).mission).toBe(acme.mission);
  });

  it("gives the company a month budget with a hard stop", async () => {
    const { body } = await create();
    const overview = await (await ctx.request("GET", `/api/v1/companies/${body.id}/budgets`)).json();
    expect(overview.policies).toContainEqual(
      expect.objectContaining({ scopeKind: "company", scopeId: body.id, windowKind: "month", amountCents: MANAGER_MONTHLY_BUDGET_CENTS, hardStopEnabled: true }),
    );
  });

  /** Part 5, Task 5.4 and Part A: one bank for each team, set up for what the team learns from. */
  it("sets the team bank's retain mission and turns on redaction", async () => {
    const { res, body } = await create();
    expect(res.status).toBe(201);
    expect((await aTeam(body.id)).id).toBeTruthy();
    const config = await ctx.hindsight.getBankConfig(teamBank);
    expect(config.retainMission).toBe(BANK_RETAIN_MISSION);
    for (const kept of ["Keep each decision, with who made it and why.", "Keep each result, with its number and the date it was true.", "Keep each correction from a person.", "Keep each lesson from an agent's look-back"]) expect(config.retainMission).toContain(kept);
    for (const never of ["status change", "greeting", "an instruction that only repeats an earlier one", "raw tool output", "a secret"]) expect(config.retainMission).toContain(never);
    expect(config.memoryDefense).toEqual({ enabled: true, rules: [{ on: "sensitive_data", action: "redact" }] });
    // No team is installed yet, so the bank has no observation strategy.
    expect(config.observationStrategies).toEqual([]);
  });

  it("creates no team when Hindsight refuses the team bank's config", async () => {
    const { body: company } = await create();
    const real = ctx.hindsight.updateBankConfig;
    ctx.hindsight.updateBankConfig = async (bankId) => {
      throw new HindsightError({ operation: "updateBankConfig", bankId, message: "Hindsight updateBankConfig failed with HTTP 422" });
    };
    try {
      const res = await ctx.request("POST", `/api/v1/companies/${company.id}/teams`, { name: "Studio", slug: "studio" });
      expect(res.status).toBe(502);
      expect((await res.json()).error.details).toEqual({ operation: "updateBankConfig", bankId: teamBank });
    } finally {
      ctx.hindsight.updateBankConfig = real;
    }
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/teams`)).json()).items).toEqual([]);
  });

  it("accepts an explicit task key and disposition, and a team bank takes the disposition", async () => {
    const { res, body } = await create({ ...acme, taskKey: "ACM", settings: { disposition: { skepticism: 5, literalism: 1, empathy: 2 } } });
    expect(res.status).toBe(201);
    expect(body.taskKey).toBe("ACM");
    await aTeam(body.id);
    expect(ctx.hindsight.banks.get(teamBank)?.disposition).toEqual({ skepticism: 5, literalism: 1, empathy: 2 });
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
    expect(body.error.details).toEqual({ operation: "ensureBank", bankId: teamBank });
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
    await aTeam(created.id);
    const res = await ctx.request("PATCH", `/api/v1/companies/${created.id}`, {
      mission: "Ship two videos a week",
      settings: { disposition: { skepticism: 4, literalism: 3, empathy: 3 } },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mission).toBe("Ship two videos a week");
    expect(body.settings.disposition.skepticism).toBe(4);
    expect(new Date(body.updatedAt).getTime()).toBeGreaterThanOrEqual(new Date(created.updatedAt).getTime());
    expect(ctx.hindsight.banks.get(teamBank)).toMatchObject({ reflectMission: "", disposition: { skepticism: 4, literalism: 3, empathy: 3 } });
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
    const res = await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { mission: "new", settings: { disposition: { skepticism: 5, literalism: 3, empathy: 3 } } });
    expect(res.status).toBe(502);
    ctx.hindsight.setUnreachable(null);
    const after = await (await ctx.request("GET", `/api/v1/companies/${created.id}`)).json();
    expect(after.mission).toBe(acme.mission);
    expect(after.settings.disposition.skepticism).not.toBe(5);
    expect((await missionDoc(created.id)).currentRevision.revisionNumber).toBe(1);
  });

  /** I1: every prompt reads the mission document. So a mission patch is a revision by the person, and the column follows. */
  it("writes a mission change as a revision of the mission document by the person", async () => {
    const { body: created } = await create();
    const res = await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { mission: "Ship two videos a week" });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()).mission).toBe("Ship two videos a week");
    expect((await missionDoc(created.id)).currentRevision).toMatchObject({
      revisionNumber: 2,
      body: "Ship two videos a week",
      author: { kind: "user", id: ctx.operator.id },
      summary: "The person changed the mission in the organization's settings.",
    });
    // The same text again writes no revision.
    await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { mission: "Ship two videos a week" });
    expect((await missionDoc(created.id)).currentRevision.revisionNumber).toBe(2);
  });

  it("keeps the document and the column when Hindsight fails after a mission change", async () => {
    const { body: created } = await create();
    await aTeam(created.id);
    ctx.hindsight.setUnreachable("timeout");
    const res = await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { mission: "Ship two videos a week" });
    expect(res.status, await res.clone().text()).toBe(200);
    const doc = await missionDoc(created.id);
    const put = await ctx.request("PUT", `/api/v1/companies/${created.id}/documents/${doc.id}`, { body: "Ship three videos a week", summary: "More." });
    expect(put.status, await put.clone().text()).toBe(200);
    ctx.hindsight.setUnreachable(null);
    expect((await missionDoc(created.id)).currentRevision).toMatchObject({ revisionNumber: 3, body: "Ship three videos a week" });
    expect((await (await ctx.request("GET", `/api/v1/companies/${created.id}`)).json()).mission).toBe("Ship three videos a week");
  });

  it("brings the column back in step when the person restores the mission after a patch", async () => {
    const { body: created } = await create();
    await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { mission: "Ship two videos a week" });
    const doc = await missionDoc(created.id);
    const res = await ctx.request("POST", `/api/v1/companies/${created.id}/documents/${doc.id}/revisions/1/restore`, {});
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await (await ctx.request("GET", `/api/v1/companies/${created.id}`)).json()).mission).toBe(acme.mission);
  });

  /** I4: the prompt and the column keep 20,000 characters. A longer mission is refused on every document path. */
  it("refuses a mission over 20,000 characters on the document routes", async () => {
    const { body: created } = await create();
    const doc = await missionDoc(created.id);
    const tooLong = "x".repeat(20_001);
    const put = await ctx.request("PUT", `/api/v1/companies/${created.id}/documents/${doc.id}`, { body: tooLong, summary: "Longer." });
    expect(put.status).toBe(400);
    expect((await put.json()).error.message).toBe("The mission is too long. Keep it under 20,000 characters.");
    // A revision written before the limit existed cannot come back either.
    await ctx.db.insert(documentRevisions).values({ id: newId(), companyId: created.id, documentId: doc.id, revisionNumber: 2, body: tooLong, authorKind: "user", authorId: ctx.operator.id, summary: null, runId: null });
    await ctx.request("PUT", `/api/v1/companies/${created.id}/documents/${doc.id}`, { body: "Short again.", summary: "Short." });
    const restore = await ctx.request("POST", `/api/v1/companies/${created.id}/documents/${doc.id}/revisions/2/restore`, {});
    expect(restore.status).toBe(400);
    expect((await restore.json()).error.message).toBe("The mission is too long. Keep it under 20,000 characters.");
    expect((await (await ctx.request("GET", `/api/v1/companies/${created.id}`)).json()).mission).toBe("Short again.");
    // A team mission made by hand has the same limit.
    await ctx.services.documents.remove(created.id, doc.id);
    const post = await ctx.request("POST", `/api/v1/companies/${created.id}/documents`, { ownerKind: "company", ownerId: created.id, key: "mission", title: "The organization's mission", body: tooLong });
    expect(post.status).toBe(400);
  });
});

describe("DELETE /api/v1/companies/{id}", () => {
  it("deletes the company and keeps the team banks by default", async () => {
    const { body: created } = await create();
    await aTeam(created.id);
    const res = await ctx.request("DELETE", `/api/v1/companies/${created.id}`);
    expect(res.status).toBe(204);
    expect((await ctx.request("GET", `/api/v1/companies/${created.id}`)).status).toBe(404);
    expect(ctx.hindsight.banks.has(teamBank)).toBe(true);
    expect((await (await ctx.request("GET", "/api/v1/me")).json()).memberships).toEqual([]);
  });

  it("deletes every team bank too when deleteBank=true", async () => {
    const { body: created } = await create();
    await aTeam(created.id);
    await createTeam(ctx, created.id, { name: "Search", slug: "search" });
    expect((await ctx.request("DELETE", `/api/v1/companies/${created.id}?deleteBank=true`)).status).toBe(204);
    expect(ctx.hindsight.banks.has(teamBank)).toBe(false);
    expect(ctx.hindsight.banks.has("hos-acme-video-search")).toBe(false);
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

describe("GET /api/v1/companies/{companyId}/memory", () => {
  it("returns the sum of the team banks' stats and mental-model counts", async () => {
    const { body: created } = await create();
    await aTeam(created.id);
    await createTeam(ctx, created.id, { name: "Search", slug: "search" });
    ctx.hindsight.addDocument(teamBank, ["company"]);
    ctx.hindsight.addDocument("hos-acme-video-search", ["company"]);
    ctx.hindsight.setMentalModels(teamBank, 2);
    const res = await ctx.request("GET", `/api/v1/companies/${created.id}/memory`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect({ ...body, bankIds: [...body.bankIds].sort() }).toEqual({
      bankIds: ["hos-acme-video-search", teamBank],
      memories: 0,
      documents: 2,
      observations: 0,
      // The 2 set here, and the bank template's "What the person told us" in each of the 2 banks (Task I1).
      mentalModels: 4,
      lastMemoryWriteAt: null,
      lastConsolidatedAt: null,
      pendingOperations: 0,
      failedOperations: 0,
    });
  });

  it("maps a Hindsight failure to 502 and an unknown company to 404", async () => {
    const { body: created } = await create();
    await aTeam(created.id);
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
      await createTeam(linked, created.id, { name: "Studio", slug: "studio" });
      const memory = await (await linked.request("GET", `/api/v1/companies/${created.id}/memory`)).json();
      expect(memory.hindsightUrl).toBe(`http://localhost:3001/banks/${teamBank}`);
    } finally {
      await linked.close();
    }
  });
});
