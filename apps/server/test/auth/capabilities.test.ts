import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { newId, users } from "@hindsight-os/db";
import type { MemberRole, TenancySlot } from "@hindsight-os/shared";
import { ForbiddenError, NotFoundError, UnauthorizedError } from "../../src/errors";
import { defaultTenancy } from "../../src/slots/defaults";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { actingMember, requireCapability, requireInstanceAdmin } from "../../src/auth/capabilities";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});

/** The resolver reads the principal off the context. These tests set it before the call. */
function requestAs(principal: unknown) {
  const variables = new Map<string, unknown>([["principal", principal]]);
  return {
    req: { header: () => undefined },
    set: (key: string, value: unknown) => variables.set(key, value),
    get: (key: string) => variables.get(key),
  } as never;
}
const asUser = (id: string) => requestAs({ kind: "user", user: { id } });

const principal = (async (c: { get: (key: string) => unknown }) => c.get("principal")) as never;

/** A TENANCY slot that gives each person the role in `roles`, in every organization, and nothing to anyone else. */
function tenancyWith(roles: Record<string, MemberRole>): TenancySlot {
  return { ...defaultTenancy, role: async (person) => roles[person.id] ?? null };
}
const deps = (tenancy: TenancySlot = defaultTenancy) => ({ db: ctx.db, principal, tenancy });

async function person(): Promise<string> {
  const id = newId();
  await ctx.db.insert(users).values({ id, slug: `p-${id.slice(0, 8)}`, displayName: "Second person", avatarSeed: id });
  return id;
}

describe("the person-side gate", () => {
  it("gives the Boss every capability through the default TENANCY slot", async () => {
    const member = await actingMember(deps(), asUser(ctx.operator.id), companyId);
    expect(member.role).toBe("owner");
    await expect(requireCapability(deps(), asUser(ctx.operator.id), companyId, "company:delete")).resolves.toMatchObject({ role: "owner" });
  });

  it("reads the role from the TENANCY slot", async () => {
    const viewer = await person();
    const tenancy = tenancyWith({ [viewer]: "viewer" });
    await expect(requireCapability(deps(tenancy), asUser(viewer), companyId, "tasks:write")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(requireCapability(deps(tenancy), asUser(viewer), companyId, "company:read")).resolves.toMatchObject({ role: "viewer" });
  });

  it("refuses a person with no role with the same 403 as a person who lacks the capability", async () => {
    const stranger = await person();
    const asStranger = requireCapability(deps(tenancyWith({})), asUser(stranger), companyId, "company:read");
    await expect(asStranger).rejects.toBeInstanceOf(ForbiddenError);
    await expect(asStranger).rejects.toMatchObject({ status: 403 });
  });

  it("names the capability and the role in the refusal, so the web can say which", async () => {
    const member = await person();
    await expect(requireCapability(deps(tenancyWith({ [member]: "member" })), asUser(member), companyId, "secrets:write")).rejects.toMatchObject({
      code: "missing_capability",
      details: { capability: "secrets:write", role: "member" },
    });
  });

  it("gives the slot the organization the request names", async () => {
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    const member = await person();
    const tenancy: TenancySlot = { ...defaultTenancy, role: async (_person, organization) => (organization.id === other ? "member" : null) };
    await expect(requireCapability(deps(tenancy), asUser(member), other, "tasks:write")).resolves.toMatchObject({ role: "member" });
    await expect(requireCapability(deps(tenancy), asUser(member), companyId, "company:read")).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("answers 404 for an organization that does not exist", async () => {
    await expect(actingMember(deps(), asUser(ctx.operator.id), newId())).rejects.toBeInstanceOf(NotFoundError);
  });

  it("lets a person run the instance, and refuses an agent", async () => {
    await expect(requireInstanceAdmin(deps(), asUser(ctx.operator.id))).resolves.toMatchObject({ id: ctx.operator.id });
    const agent = requestAs({ kind: "agent", agentId: newId(), companyId, keyId: newId(), claims: [], runId: null, taskId: null });
    await expect(requireInstanceAdmin(deps(), agent)).rejects.toBeInstanceOf(UnauthorizedError);
  });
});
