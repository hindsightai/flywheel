import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { companyMembers, newId, principalPermissionGrants, userCredentials, users } from "@hindsight-os/db";
import type { MemberRole } from "@hindsight-os/shared";
import { ForbiddenError } from "../errors";
import { createCompany } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { actingMember, requireCapability, requireInstanceAdmin } from "./capabilities";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});

/** The resolver reads the principal off the context; these tests drive it with one already decided. */
function requestAs(userId: string | null) {
  const variables = new Map<string, unknown>();
  if (userId) variables.set("principal", { kind: "user", user: { id: userId } });
  return {
    req: { header: () => undefined },
    set: (key: string, value: unknown) => variables.set(key, value),
    get: (key: string) => variables.get(key),
  } as never;
}

/** The app's own resolver caches onto the context; here the context arrives with the answer already set. */
const principal = (async (c: { get: (key: string) => unknown }) => c.get("principal")) as never;
const deps = () => ({ db: ctx.db, principal });

async function person(role: MemberRole, grants: string[] = []): Promise<string> {
  const id = newId();
  await ctx.db.insert(users).values({ id, slug: `p-${id.slice(0, 8)}`, displayName: `A ${role}`, email: `${id.slice(0, 8)}@example.com`, avatarSeed: id });
  await ctx.db.insert(companyMembers).values({ companyId, userId: id, role });
  for (const capability of grants) await ctx.db.insert(principalPermissionGrants).values({ id: newId(), companyId, userId: id, capability });
  return id;
}

/** Claiming the instance is what turns roles on; before it there is one person and they are the instance. */
async function claimInstance(): Promise<void> {
  await ctx.db.insert(userCredentials).values({ userId: ctx.operator.id, passwordHash: "scrypt$32768$8$1$c2FsdA$aGFzaA" });
}

describe("the person-side gate", () => {
  it("treats the local operator as an owner of everything while the instance is unclaimed", async () => {
    const member = await actingMember(deps(), requestAs(ctx.operator.id), companyId);
    expect(member.role).toBe("owner");
    await expect(requireCapability(deps(), requestAs(ctx.operator.id), companyId, "company:delete")).resolves.toMatchObject({ role: "owner" });
  });

  it("starts reading roles the moment the instance is claimed", async () => {
    await claimInstance();
    const viewer = await person("viewer");
    await expect(requireCapability(deps(), requestAs(viewer), companyId, "tasks:write")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(requireCapability(deps(), requestAs(viewer), companyId, "company:read")).resolves.toMatchObject({ role: "viewer" });
  });

  it("refuses somebody who is not a member at all, with the same answer as somebody who lacks the capability", async () => {
    await claimInstance();
    const stranger = newId();
    await ctx.db.insert(users).values({ id: stranger, slug: "stranger", displayName: "Stranger", email: "stranger@example.com", avatarSeed: stranger });
    const asStranger = requireCapability(deps(), requestAs(stranger), companyId, "company:read");
    await expect(asStranger).rejects.toBeInstanceOf(ForbiddenError);
    // Not a 404 and not a different code: a distinguishable answer lets anyone with an account enumerate
    // which companies exist on the instance.
    await expect(asStranger).rejects.toMatchObject({ status: 403 });
  });

  it("names the capability and the role in the refusal, so the web can say which", async () => {
    await claimInstance();
    const member = await person("member");
    await expect(requireCapability(deps(), requestAs(member), companyId, "secrets:write")).rejects.toMatchObject({
      code: "missing_capability",
      details: { capability: "secrets:write", role: "member" },
    });
  });

  it("lets a personal grant lift one capability without changing the role", async () => {
    await claimInstance();
    const granted = await person("member", ["secrets:write"]);
    await expect(requireCapability(deps(), requestAs(granted), companyId, "secrets:write")).resolves.toMatchObject({ role: "member" });
    // And only the one: a grant is not a promotion.
    await expect(requireCapability(deps(), requestAs(granted), companyId, "members:manage")).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("keeps a grant inside its own company", async () => {
    // Created before claiming: once the instance is claimed the HTTP door needs a session, which is W1.7.
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    await claimInstance();
    const granted = await person("member", ["secrets:write"]);
    await ctx.db.insert(companyMembers).values({ companyId: other, userId: granted, role: "member" });
    await expect(requireCapability(deps(), requestAs(granted), companyId, "secrets:write")).resolves.toBeDefined();
    await expect(requireCapability(deps(), requestAs(granted), other, "secrets:write")).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("does not let owning a company make somebody an instance administrator", async () => {
    await claimInstance();
    const owner = await person("owner");
    await expect(requireInstanceAdmin(deps(), requestAs(owner))).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("leaves instance administration open while the instance is unclaimed, like everything else in local mode", async () => {
    await expect(requireInstanceAdmin(deps(), requestAs(ctx.operator.id))).resolves.toMatchObject({ id: ctx.operator.id });
  });
});
