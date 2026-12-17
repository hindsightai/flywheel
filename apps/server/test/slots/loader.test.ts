import { join } from "node:path";
import type { User } from "@hindsightai/shared";
import { silentLog } from "../support/harness";
import { defaultSlots } from "../../src/slots/defaults";
import { loadSlots, SlotLoadError } from "../../src/slots/loader";

const fixtures = join(__dirname, "../support/fixtures/slots.ts");
const boss = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f51", slug: "boss", displayName: "Boss" } as User;
const defaults = () => defaultSlots({ hindsightUrl: "http://hs.test", hindsightApiKey: "key-1", operator: async () => boss });
const load = (env: Record<string, string>) => loadSlots({ env, context: { db: null, log: silentLog }, defaults: defaults() });

describe("loadSlots", () => {
  it("uses every default when no variable is set", async () => {
    const { slots, provides } = await load({});
    expect(await slots.IDENTITY.identify(new Request("http://flywheel.test/"))).toBe(boss);
    const organization = { id: "o1", slug: "acme", hindsightBankId: null };
    expect(await slots.TENANCY.organizations(boss, [organization])).toEqual([organization]);
    expect(await slots.TENANCY.role(boss, organization)).toBe("owner");
    expect(await slots.TENANCY.mayCreate(boss)).toBe(true);
    expect(await slots.USAGE.beforeRun({ organizationId: "o1", agentId: "a1", taskId: null, reason: "manual" })).toEqual({ allow: true });
    const team = { id: "t1", slug: "video", hindsightBankId: null };
    expect(await slots.MEMORY.forOrganization(organization, team)).toEqual({ url: "http://hs.test", apiKey: "key-1", bankId: expect.stringMatching(/^flywheel-acme-video-[A-Za-z0-9_-]{8}$/) });
    expect(await slots.MEMORY.forOrganization(organization, { ...team, hindsightBankId: "stored-bank" })).toMatchObject({ bankId: "stored-bank" });
    expect(await slots.HTTP.handle(new Request("http://flywheel.test/api/v1/ext/x"))).toBeNull();
    expect(provides).toEqual({ signIn: false, organizationSwitch: false, members: false, billing: false });
  });

  it("isolates identically named teams on separate installs and preserves bank identity across renames", async () => {
    const memory = defaults().MEMORY;
    const org = { id: crypto.randomUUID(), slug: "my-organization", hindsightBankId: null };
    const team = { id: crypto.randomUUID(), slug: "video-team", hindsightBankId: null };
    const first = await memory.forOrganization(org, team);
    const second = await memory.forOrganization({ ...org, id: crypto.randomUUID() }, { ...team, id: crypto.randomUUID() });
    expect(first.bankId).toMatch(/^flywheel-my-organization-video-team-[A-Za-z0-9_-]{8}$/);
    const long = await memory.forOrganization({ ...org, slug: "long-organization-name".repeat(2) }, { ...team, slug: "marketing-team-name".repeat(3) });
    expect(long.bankId).toMatch(/^flywheel-long-organization.*-marketing-team-name.*-[A-Za-z0-9_-]{8}$/);
    expect(long.bankId.length).toBeLessThanOrEqual(63);
    expect(second.bankId).not.toBe(first.bankId);
    expect((await memory.forOrganization({ ...org, slug: "renamed" }, { ...team, slug: "new-name", hindsightBankId: first.bankId })).bankId).toBe(first.bankId);
    for (const storedId of ["flywheel-my-organization-video-team", "hos2-my-organization-video-team-Abcd1234"]) {
      expect((await memory.forOrganization(org, { ...team, hindsightBankId: storedId })).bankId).toBe(storedId);
    }
  });

  it("loads the export that a variable names, and gives it the other variables of its slot as config", async () => {
    const { slots, provides } = await load({ FLYWHEEL_USAGE_EXTENSION: `${fixtures}#RefusingUsage`, FLYWHEEL_USAGE_REFUSE: "1", FLYWHEEL_USAGE_MESSAGE: "Your credits ran out.", FLYWHEEL_USAGE_STATUS: "402", FLYWHEEL_IDENTITY_REFUSE: "0" });
    expect(await slots.USAGE.beforeRun({ organizationId: "o1", agentId: "a1", taskId: null, reason: "manual" })).toEqual({ allow: false, status: 402, message: "Your credits ran out." });
    // The other slots stay their defaults.
    expect(await slots.TENANCY.mayCreate(boss)).toBe(true);
    expect(provides.billing).toBe(true);
  });

  it("stops boot with a sentence that names the variable when the module cannot load", async () => {
    const failure = load({ FLYWHEEL_IDENTITY_EXTENSION: "/nowhere/no-such-module.js#Identity" });
    await expect(failure).rejects.toBeInstanceOf(SlotLoadError);
    await expect(failure).rejects.toThrow(/^FLYWHEEL_IDENTITY_EXTENSION names the module "\/nowhere\/no-such-module\.js", and the server cannot load it: /);
  });

  it("stops boot when the variable names no export", async () => {
    await expect(load({ FLYWHEEL_IDENTITY_EXTENSION: fixtures })).rejects.toThrow('FLYWHEEL_IDENTITY_EXTENSION must be "<module>#<export>". It is "' + fixtures + '".');
  });

  it("stops boot when the module has no such export", async () => {
    await expect(load({ FLYWHEEL_IDENTITY_EXTENSION: `${fixtures}#nobody` })).rejects.toThrow(`FLYWHEEL_IDENTITY_EXTENSION names the export "nobody", and the module "${fixtures}" has no such export.`);
  });

  it("stops boot when the export is not the slot", async () => {
    await expect(load({ FLYWHEEL_IDENTITY_EXTENSION: `${fixtures}#notASlot` })).rejects.toThrow(`FLYWHEEL_IDENTITY_EXTENSION names "notASlot". The IDENTITY slot needs the methods identify, and the export does not have identify.`);
  });
});
