"use client";

import { useState } from "react";
import type { AccessConnectBinding, ConnectWay, PendingConnect, ToolWays } from "@hindsightai/shared";
import { useRouter } from "@/i18n/navigation";
import { useCreatePendingConnect } from "@/lib/api/connector-ways";
import { useConnectConnector } from "@/lib/api/connectors";
import { useErrorToast } from "@/lib/api/errors";

/**
 * What a click on one way does, for the connector ways. The caller handles the browser way, because each screen
 * signs in its own way.
 *
 * - An aggregator the organization holds: connect the tool through it, and open its sign-in in a new tab.
 * - An aggregator it does not hold: save a pending connect. With `onSetUp`, the caller opens the aggregator setup on
 *   its own page. Without it, the Connectors page opens the setup, finishes the connect and goes back to `returnPath`.
 * - A direct way: open the tool in the connector browse, where its own dialog connects it.
 *
 * `awaiting` is the tool whose sign-in page opened, until the caller reads it as connected. The caller polls
 * while it is set.
 */
export function useConnectWay(companyId: string, slug: string, returnPath: string, options: { onSetUp?: (pending: PendingConnect) => void; accessRequest?: AccessConnectBinding | undefined; directAccessRequest?: AccessConnectBinding | undefined; onAuthorization?: () => void } = {}) {
  const router = useRouter();
  const toastError = useErrorToast();
  const connect = useConnectConnector(companyId);
  const createPending = useCreatePendingConnect(companyId);
  const [authorizationUrl, setAuthorizationUrl] = useState<string | null>(null);
  const [awaiting, setAwaiting] = useState<string | null>(null);

  const run = (tool: ToolWays, way: ConnectWay) => {
    setAuthorizationUrl(null);
    if (way.kind === "aggregator" && way.held) {
      connect.mutate(
        { identity: tool.identity, provider: way.provider, ...(options.accessRequest ? { accessRequest: options.accessRequest } : {}) },
        {
          onSuccess: (result) => {
            options.onAuthorization?.();
            if (result.status === "authorization_required" && result.authorizationUrl) {
              setAuthorizationUrl(result.authorizationUrl);
              window.open(result.authorizationUrl, "_blank", "noopener,noreferrer");
              setAwaiting(tool.identity);
            }
          },
          onError: (err) => toastError(err),
        },
      );
    } else if (way.kind === "aggregator") {
      createPending.mutate({ provider: way.provider, identity: tool.identity, returnPath, ...(options.accessRequest ? { accessRequest: options.accessRequest } : {}) }, { onSuccess: (pending) => (options.onSetUp ? options.onSetUp(pending) : router.push(`/c/${slug}/connectors?pending=${pending.id}`)) });
    } else if (way.kind === "direct") {
      const params = new URLSearchParams({ section: "browse", q: tool.name });
      const binding = options.directAccessRequest ?? options.accessRequest;
      if (binding && tool.identity === "elevenlabs" && way.methodKey === "api_key") {
        params.set("identity", tool.identity);
        params.set("requestId", binding.requestId);
        params.set("attempt", binding.expectedAttemptId);
      }
      router.push(`/c/${slug}/connectors?${params}`);
    }
  };
  return { run, authorizationUrl, busy: connect.isPending || createPending.isPending, awaiting, awaitTool: setAwaiting, stopAwaiting: () => setAwaiting(null) };
}
