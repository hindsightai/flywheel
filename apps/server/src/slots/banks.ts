import { createRealHindsight, type HindsightBanks } from "@hindsight-os/hindsight-client";
import type { MemorySlot, SlotOrganization, SlotTeam } from "@hindsight-os/shared";

/** One team's memory: the client for its organization's Hindsight server and key, and the team's bank id. */
export interface OrganizationBank {
  hindsight: HindsightBanks;
  bankId: string;
}

/** Every service asks this for a team's bank and client. Nothing else derives a bank id. */
export interface OrganizationBanks {
  for(organization: SlotOrganization, team: SlotTeam): Promise<OrganizationBank>;
  /** Called after a team's bank is made and its id is stored on the team. `app.ts` sets it. It must not throw. */
  bankCreated?: ((companyId: string, teamId: string) => void) | undefined;
}

export interface OrganizationBanksOptions {
  memory: MemorySlot;
  /** The client that the server built at boot, for the configured server and key. */
  client: HindsightBanks;
  url: string;
  apiKey: string | undefined;
  /** `HOS_HINDSIGHT_MODE=fake`: every organization uses the one fake client, so nothing leaves the process. */
  fake: boolean;
  /** Builds a client for another server or key. A test gives its own. */
  connect?: ((url: string, apiKey: string | undefined) => HindsightBanks) | undefined;
}

/**
 * The MEMORY slot, turned into clients. A target on the configured server and key gets the boot client, so the
 * default behaves as before the slots. Any other server and key gets one client, kept for the next call.
 */
export function createOrganizationBanks(options: OrganizationBanksOptions): OrganizationBanks {
  const key = (url: string, apiKey: string | undefined) => `${url}\n${apiKey ?? ""}`;
  const clients = new Map<string, HindsightBanks>([[key(options.url, options.apiKey), options.client]]);
  const connect = options.connect ?? ((baseUrl, apiKey) => createRealHindsight({ baseUrl, apiKey }));
  return {
    async for(organization, team) {
      const target = await options.memory.forOrganization(organization, team);
      if (options.fake) return { hindsight: options.client, bankId: target.bankId };
      const k = key(target.url, target.apiKey);
      let client = clients.get(k);
      if (!client) {
        client = connect(target.url, target.apiKey);
        clients.set(k, client);
      }
      return { hindsight: client, bankId: target.bankId };
    },
  };
}
