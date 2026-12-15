"use client";

import { useTranslations } from "next-intl";
import type { Agent, ConnectionGrant } from "@hindsight-os/shared";
import { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useCreateConnectionGrant, useRevokeConnectionGrant } from "@/lib/api/tool-access";

/**
 * Who this connection is for. Picking an agent grants it — there is no second Add step to press, which is the
 * only kind of change standing rule 2 allows.
 *
 * A refusal is shown as the server wrote it. `low_trust_write_tool` is one of the five sentences the server
 * composes, because a 403 body has no renderer on the other side; repeating it here as a key would be two
 * places to keep one sentence true.
 */
export function ConnectionGrants({ companyId, connectionId, grants, agents, readOnly = false }: { companyId: string; connectionId: string; grants: ConnectionGrant[]; agents: Agent[]; readOnly?: boolean }) {
  const t = useTranslations("connectors.grants");
  const message = useApiErrorMessage();
  const grant = useCreateConnectionGrant(companyId, connectionId);
  const revoke = useRevokeConnectionGrant(companyId, connectionId);

  const active = grants.filter((row) => row.status === "active");
  const granted = new Set(active.map((row) => row.agentId));
  const available = agents.filter((agent) => agent.status === "active" && !granted.has(agent.id));
  const nameOf = (agentId: string) => agents.find((agent) => agent.id === agentId)?.name ?? agentId;
  const failure = grant.error ? message(grant.error) : revoke.error ? message(revoke.error) : undefined;

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("heading")}</h2>
      {active.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {active.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-border bg-card px-3 py-2">
              <span className="text-[13px] text-foreground">{row.kind === "organization" ? t("organization") : t("agent", { name: nameOf(row.agentId ?? "") })}</span>
              {!readOnly && <Button variant="ghost" size="sm" onClick={() => revoke.mutate(row.id)} disabled={revoke.isPending}>
                {t("revoke")}
              </Button>}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && <><p className="text-sm text-muted-foreground">{t("effect")}</p><Select
        value=""
        onValueChange={(agentId) => {
          grant.reset();
          grant.mutate({ kind: "agent", agentId });
        }}
        disabled={available.length === 0 || grant.isPending}
      >
        <SelectTrigger aria-label={t("add")} className="w-full sm:w-72">
          <SelectValue placeholder={available.length === 0 ? t("allGranted") : t("add")} />
        </SelectTrigger>
        <SelectContent>
          {available.map((agent) => (
            <SelectItem key={agent.id} value={agent.id}>
              {agent.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select></>}
      {failure ? (
        <p role="alert" className="text-[13px] leading-[19px] text-danger-text">
          {failure}
        </p>
      ) : null}
    </section>
  );
}
