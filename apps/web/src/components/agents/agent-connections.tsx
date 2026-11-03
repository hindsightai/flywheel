"use client";

import { useTranslations } from "next-intl";
import type { AgentToolSwitch } from "@hindsight-os/shared";
import { SectionLabel, Switch } from "@hindsight-os/ui";
import { useErrorToast } from "@/lib/api/errors";
import { useAgentToolSwitches, usePutAgentToolSwitch } from "@/lib/api/tool-access";

/**
 * The tools this agent's scope reaches, by connection, each with a switch.
 *
 * A switch is on by default. Turned off, it stops this agent from using that tool. The tool's scope does not
 * change, so the other agents keep it. A tool switched off is not on the agent's tool list, so these rows draw
 * even when that list is empty.
 */
export function AgentConnections({ companyId, agentId }: { companyId: string; agentId: string }) {
  const t = useTranslations("tools");
  const toastError = useErrorToast();
  const switches = useAgentToolSwitches(companyId, agentId);
  const put = usePutAgentToolSwitch(companyId, agentId);
  const items = switches.data ?? [];
  if (items.length === 0) return null;

  const groups = new Map<string, AgentToolSwitch[]>();
  for (const item of items) groups.set(item.connectionId, [...(groups.get(item.connectionId) ?? []), item]);

  return (
    <section aria-labelledby="agent-connectors" className="flex flex-col gap-3">
      <div>
        <SectionLabel id="agent-connectors">{t("connectorsHeading")}</SectionLabel>
        <p className="mt-1 text-[12px] leading-[17px] text-muted-foreground">{t("connectorsHint")}</p>
      </div>
      {[...groups].map(([connectionId, tools]) => (
        <div key={connectionId} className="flex flex-col gap-2">
          <h3 className="text-[13px] font-medium text-foreground">{tools[0]?.connectionName}</h3>
          <ul className="flex flex-col overflow-hidden rounded-lg border border-border bg-card">
            {tools.map((tool) => (
              <li key={tool.identity} className="flex items-center gap-3 border-b border-border/40 px-[21px] py-3 last:border-b-0">
                <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{tool.name}</span>
                <Switch
                  checked={tool.on}
                  disabled={put.isPending}
                  aria-label={tool.name}
                  onCheckedChange={(on) => put.mutate({ connectionId, identity: tool.identity, on }, { onError: (err) => toastError(err) })}
                />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
