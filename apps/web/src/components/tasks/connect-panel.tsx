"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { ConnectWay, TaskDetail } from "@hindsight-os/shared";
import { Button, Label, RadioGroup, RadioGroupItem, SectionLabel } from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { useConnectTask, useCreatePendingConnect, usePickConnectTool } from "@/lib/api/connector-ways";
import { useConnectConnector } from "@/lib/api/connectors";
import { useErrorToast } from "@/lib/api/errors";
import { useAcceptInteraction, useTaskInteractions } from "@/lib/api/interactions";
import { ConnectorLogo } from "@/components/connectors/connector-logo";
import { WaysList } from "@/components/connectors/ways-list";
import { CardSkeleton } from "@/components/page-skeleton";

/**
 * A connect task: the tools of the slot's kind, and the ways to connect the one the person picks.
 *
 * The suggested tool is picked until the person picks another. A pick is stored on the task. A connector way
 * closes the task when the server reads the tool as connected. Only the browser way has "I connected it": the
 * server cannot read a browser sign-in, so the person says so.
 */
export function ConnectPanel({ companyId, slug, task }: { companyId: string; slug: string; task: TaskDetail }) {
  const t = useTranslations("task.connect");
  const router = useRouter();
  const toastError = useErrorToast();
  const view = useConnectTask(companyId, task.id);
  const pick = usePickConnectTool(companyId, task.id);
  const connect = useConnectConnector(companyId);
  const createPending = useCreatePendingConnect(companyId);
  const interactions = useTaskInteractions(companyId, task.id);
  const accept = useAcceptInteraction(companyId);
  // The pick shows at once. The server stores it in the background.
  const [chosen, setChosen] = useState<string | null>(null);

  if (view.isPending) return <CardSkeleton className="h-40" />;
  if (!view.data) return null;
  const tools = view.data.tools.tools;
  const pickedIdentity = chosen ?? view.data.picked ?? view.data.suggested ?? tools[0]?.identity ?? null;
  const picked = tools.find((tool) => tool.identity === pickedIdentity) ?? tools[0] ?? null;
  // The setup request of a connect task. Its accept is "I connected it".
  const setupRequest = (interactions.data ?? []).find((interaction) => interaction.status === "pending" && interaction.kind === "confirmation") ?? null;

  const choose = (identity: string) => {
    setChosen(identity);
    pick.mutate(identity);
  };

  const onConnect = (way: ConnectWay) => {
    if (!picked) return;
    switch (way.kind) {
      case "aggregator":
        if (way.held) {
          connect.mutate(
            { identity: picked.identity, provider: way.provider },
            {
              onSuccess: (result) => {
                if (result.status === "authorization_required" && result.authorizationUrl) window.open(result.authorizationUrl, "_blank", "noopener,noreferrer");
              },
              onError: (err) => toastError(err),
            },
          );
          return;
        }
        // The organization does not hold the aggregator. Save the connect, set the aggregator up, then come back.
        createPending.mutate({ provider: way.provider, identity: picked.identity, returnPath: `/c/${slug}/tasks/${task.identifier}` }, { onSuccess: (pending) => router.push(`/c/${slug}/connectors?pending=${pending.id}`) });
        return;
      case "direct":
        router.push(`/c/${slug}/connectors?section=browse&q=${encodeURIComponent(picked.name)}`);
        return;
      case "browser":
        window.open(way.signInUrl, "_blank", "noopener,noreferrer");
        return;
      case "connected":
        return;
    }
  };

  return (
    <section aria-labelledby="connect-panel" data-testid="connect-panel" className="flex flex-col gap-4 rounded-[12px] border border-border/60 bg-card p-4">
      <div>
        <SectionLabel id="connect-panel">{t("heading")}</SectionLabel>
        <p className="mt-2 text-[14px] font-medium text-foreground">{view.data.tools.label}</p>
        <p className="text-[13px] leading-[19px] text-muted-foreground">{view.data.purpose}</p>
      </div>
      <RadioGroup value={picked?.identity ?? ""} onValueChange={choose} aria-label={t("heading")} className="gap-2">
        {tools.map((tool) => (
          <div key={tool.identity} className="flex items-center gap-2.5">
            <RadioGroupItem id={`connect-tool-${tool.identity}`} value={tool.identity} />
            <ConnectorLogo slug={tool.identity} name={tool.name} logo={tool.logo} size={20} />
            <Label htmlFor={`connect-tool-${tool.identity}`} className="text-[13px] font-medium text-foreground">
              {tool.name}
            </Label>
          </div>
        ))}
      </RadioGroup>
      {picked ? (
        <div className="flex flex-col gap-2">
          <SectionLabel as="h3">{t("waysHeading", { tool: picked.name })}</SectionLabel>
          <WaysList
            tool={picked}
            onConnect={onConnect}
            extra={(way) =>
              way.kind === "browser" && setupRequest ? (
                <Button size="sm" variant="outline" disabled={accept.isPending} onClick={() => accept.mutate({ interactionId: setupRequest.id, body: {} })}>
                  {t("connectedIt")}
                </Button>
              ) : null
            }
          />
        </div>
      ) : null}
    </section>
  );
}
