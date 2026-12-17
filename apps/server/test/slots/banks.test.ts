import { createFakeHindsight, type HindsightBanks } from "@hindsightai/hindsight-client";
import type { MemorySlot } from "@hindsightai/shared";
import { createOrganizationBanks } from "../../src/slots/banks";

const acme = { id: "o1", slug: "acme", hindsightBankId: null };
const beta = { id: "o2", slug: "beta", hindsightBankId: null };
const video = { id: "t1", slug: "video", hindsightBankId: null };

describe("createOrganizationBanks", () => {
  it("gives the boot client to a team on the configured server and key", async () => {
    const client = createFakeHindsight();
    const memory: MemorySlot = { forOrganization: async (o, t) => ({ url: "http://hs.test", apiKey: "k", bankId: `flywheel-${o.slug}-${t.slug}` }) };
    const banks = createOrganizationBanks({ memory, client, url: "http://hs.test", apiKey: "k", fake: false, connect: () => { throw new Error("no other server"); } });
    expect(await banks.for(acme, video)).toEqual({ hindsight: client, bankId: "flywheel-acme-video", serviceOrigin: "http://hs.test", providerFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) });
  });

  it("builds one client for each other server and key, and keeps it", async () => {
    const built: string[] = [];
    const memory: MemorySlot = { forOrganization: async (o) => ({ url: "http://cloud.test", apiKey: `key-${o.slug}`, bankId: o.slug }) };
    const connect = (url: string, apiKey: string | undefined) => {
      built.push(`${url} ${apiKey}`);
      return createFakeHindsight() as HindsightBanks;
    };
    const banks = createOrganizationBanks({ memory, client: createFakeHindsight(), url: "http://hs.test", apiKey: undefined, fake: false, connect });
    const first = await banks.for(acme, video);
    expect((await banks.for(acme, video)).hindsight).toBe(first.hindsight);
    const second = await banks.for(beta, video);
    expect(second.hindsight).not.toBe(first.hindsight);
    expect(second.providerFingerprint).not.toBe(first.providerFingerprint);
    expect((await banks.for(acme,video)).providerFingerprint).toBe(first.providerFingerprint);
    expect(built).toEqual(["http://cloud.test key-acme", "http://cloud.test key-beta"]);
  });

  it("gives every organization the one fake client in fake mode", async () => {
    const client = createFakeHindsight();
    const memory: MemorySlot = { forOrganization: async () => ({ url: "http://cloud.test", apiKey: "other", bankId: "b" }) };
    const banks = createOrganizationBanks({ memory, client, url: "http://hs.test", apiKey: undefined, fake: true });
    expect((await banks.for(acme, video)).hindsight).toBe(client);
  });
});
