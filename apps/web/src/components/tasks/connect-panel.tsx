"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { ConnectWay, TaskDetail } from "@hindsight-os/shared";
import { Button, Label, RadioGroup, RadioGroupItem, SectionLabel } from "@hindsight-os/ui";
import { useConnectTask, usePickConnectTool } from "@/lib/api/connector-ways";
import { useAccessRequests, useSignInForAccessRequest } from "@/lib/api/access-requests";
import { useAcceptInteraction, useTaskInteractions } from "@/lib/api/interactions";
import { useRouter } from "@/i18n/navigation";
import { ConnectorLogo } from "@/components/connectors/connector-logo";
import { useConnectWay } from "@/components/connectors/use-connect-way";
import { WaysList } from "@/components/connectors/ways-list";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";

/**
 * A connect task: the tools of the slot's kind, and the ways to connect the one the person picks.
 *
 * The suggested tool is picked until the person picks another. A pick is stored on the task. A connector way
 * closes the task when the server reads the tool as connected. Only the browser way has "I connected it": the
 * server cannot read a browser sign-in, so the person says so.
 *
 * The browser way signs in on the organization's browser, so the agents can use the saved login. Setup raises a
 * sign-in request that names the task. "Sign in" starts that request's sign-in and opens the Browser tab. A task
 * with no sign-in request cannot start one, so its "Sign in" is off.
 */
export function ConnectPanel({ companyId, slug, task }: { companyId: string; slug: string; task: TaskDetail }) {
  const t = useTranslations("task.connect");
  const view = useConnectTask(companyId, task.id);
  const pick = usePickConnectTool(companyId, task.id);
  const connectWay = useConnectWay(companyId, slug, `/c/${slug}/tasks/${task.identifier}`);
  const interactions = useTaskInteractions(companyId, task.id);
  const accept = useAcceptInteraction(companyId);
  const accessRequests = useAccessRequests(companyId);
  const signIn = useSignInForAccessRequest(companyId);
  const router = useRouter();
  // The pick shows at once. The server stores it in the background.
  const [chosen, setChosen] = useState<string | null>(null);

  if (view.isPending) return <CardSkeleton className="h-40" />;
  if (view.error) return <ErrorState error={view.error} onRetry={() => void view.refetch()} />;
  if (!view.data) return null;
  const tools = view.data.tools.tools;
  const pickedIdentity = chosen ?? view.data.picked ?? view.data.suggested ?? tools[0]?.identity ?? null;
  const picked = tools.find((tool) => tool.identity === pickedIdentity) ?? tools[0] ?? null;
  // The setup request of a connect task. Its accept is "I connected it".
  const setupRequest = (interactions.data ?? []).find((interaction) => interaction.status === "pending" && interaction.kind === "confirmation") ?? null;
  // The sign-in request that setup raised for this task.
  const signInRequest = (accessRequests.data?.items ?? []).find((request) => request.status === "pending" && request.taskId === task.id) ?? null;

  const choose = (identity: string) => {
    setChosen(identity);
    pick.mutate(identity);
  };

  const onConnect = (way: ConnectWay) => {
    if (!picked) return;
    // The browser way: the organization's browser opens at the sign-in page. The person signs in there, then says
    // so with "I connected it".
    if (way.kind === "browser") {
      if (!signInRequest) return;
      signIn.mutate({ id: signInRequest.id, url: way.signInUrl }, { onSuccess: (where) => router.push(`/c/${slug}/tasks/${where.taskIdentifier}?tab=browser&browser=${where.browserId}`) });
    } else connectWay.run(picked, way);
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
            busy={connectWay.busy || signIn.isPending}
            canConnect={(way) => way.kind !== "browser" || signInRequest !== null}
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
