import type { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "./api/keys";

const channelName = "flywheel-harness-account-changes";
let channel: BroadcastChannel | undefined;

function changes() {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return undefined;
  return channel ??= new BroadcastChannel(channelName);
}

function reset(client: QueryClient, companyId: string, agentId?: string) {
  const companyKey = queryKeys.harnesses(companyId);
  return client.resetQueries({ queryKey: agentId ? [...companyKey, { agentId }] : companyKey });
}

/** Drop account-bound results synchronously, including in other open tabs. No credentials cross tabs. */
export function resetHarnessAccount(client: QueryClient, companyId: string, agentId?: string) {
  changes()?.postMessage({ companyId, agentId });
  return reset(client, companyId, agentId);
}

export function listenForHarnessAccountChanges(client: QueryClient) {
  const source = changes();
  const receive = (event: MessageEvent) => {
    const change = event.data;
    if (typeof change?.companyId !== "string" || (change.agentId !== undefined && typeof change.agentId !== "string")) return;
    void reset(client, change.companyId, change.agentId);
  };
  // Returning to a tab can follow a terminal sign-in, which sends no browser message.
  const verifyVisibleAccount = () => {
    if (document.visibilityState === "visible") void client.resetQueries({ queryKey: ["instance", "harnesses"] });
  };
  source?.addEventListener("message", receive);
  document.addEventListener("visibilitychange", verifyVisibleAccount);
  return () => {
    source?.removeEventListener("message", receive);
    document.removeEventListener("visibilitychange", verifyVisibleAccount);
  };
}
