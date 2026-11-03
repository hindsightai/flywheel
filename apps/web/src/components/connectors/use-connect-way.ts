"use client";

import { useState } from "react";
import type { ConnectWay, ToolWays } from "@hindsight-os/shared";
import { useRouter } from "@/i18n/navigation";
import { useCreatePendingConnect } from "@/lib/api/connector-ways";
import { useConnectConnector } from "@/lib/api/connectors";
import { useErrorToast } from "@/lib/api/errors";

/**
 * What a click on one way does, for the connector ways. The caller handles the browser way, because each screen
 * signs in its own way.
 *
 * - An aggregator the organization holds: connect the tool through it, and open its sign-in in a new tab.
 * - An aggregator it does not hold: save a pending connect, and open the aggregator setup on the Connectors page.
 *   After the setup, that page finishes the connect and goes back to `returnPath`.
 * - A direct way: open the tool in the connector browse, where its own dialog connects it.
 *
 * `awaiting` is the tool whose sign-in page opened, until the caller reads it as connected. The caller polls
 * while it is set.
 */
export function useConnectWay(companyId: string, slug: string, returnPath: string) {
  const router = useRouter();
  const toastError = useErrorToast();
  const connect = useConnectConnector(companyId);
  const createPending = useCreatePendingConnect(companyId);
  const [awaiting, setAwaiting] = useState<string | null>(null);

  const run = (tool: ToolWays, way: ConnectWay) => {
    if (way.kind === "aggregator" && way.held) {
      connect.mutate(
        { identity: tool.identity, provider: way.provider },
        {
          onSuccess: (result) => {
            if (result.status === "authorization_required" && result.authorizationUrl) {
              window.open(result.authorizationUrl, "_blank", "noopener,noreferrer");
              setAwaiting(tool.identity);
            }
          },
          onError: (err) => toastError(err),
        },
      );
    } else if (way.kind === "aggregator") {
      createPending.mutate({ provider: way.provider, identity: tool.identity, returnPath }, { onSuccess: (pending) => router.push(`/c/${slug}/connectors?pending=${pending.id}`) });
    } else if (way.kind === "direct") {
      router.push(`/c/${slug}/connectors?section=browse&q=${encodeURIComponent(tool.name)}`);
    }
  };
  return { run, busy: connect.isPending || createPending.isPending, awaiting, stopAwaiting: () => setAwaiting(null) };
}
