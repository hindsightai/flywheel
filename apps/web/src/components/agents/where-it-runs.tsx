"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Agent, Environment } from "@hindsightai/shared";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsightai/ui";
import { usePatchAgent } from "@/lib/api/agents";
import { inheritedEnvironment, useEnvironmentCapabilities, useEnvironments } from "@/lib/api/environments";
import { useHarnesses } from "@/lib/api/harnesses";
import { formatDateTime } from "@/lib/format";

/** Radix Select items cannot have an empty value, so "wherever the company's default is" is this sentinel. */
const COMPANY_DEFAULT = "company-default";

/**
 * "Where it runs": the agent's environment, directly under the harness picker because it answers the next
 * question. Three things make this a selector and not a decision:
 *
 *  - It is never asked for. An agent's `environmentId` is optional and absent means the company's default, which
 *    for every company is the `Local` row nobody had to make — so hiring still asks only for a role, and an
 *    operator who never opens this card sees exactly the behaviour they have today.
 *  - It offers only environments this agent's harness can actually run under, read from the live capability
 *    matrix (`AdapterModule.drivers`, one home) rather than a copy. Choosing a place that cannot work is refused
 *    at the point of choosing — the server answers `422 environment_unsupported_driver` at both doors — and when
 *    something is filtered out, one sentence says why instead of leaving a silent gap.
 *  - The first option names the company's default environment rather than saying "None", which would read as
 *    "nowhere".
 *
 * Beside the choice sits the environment's last probe, so an operator moving an agent to a cloud nobody has
 * tested sees that before the first run does. A `local` environment has nothing to probe — it is the machine the
 * server runs on — so the line is for the places that can fail to answer.
 */
export function WhereItRuns({ agent }: { agent: Agent }) {
  const t = useTranslations("agents.whereItRuns");
  const te = useTranslations("environments");
  const environments = useEnvironments(agent.companyId);
  const capabilities = useEnvironmentCapabilities(agent.companyId);
  const harnesses = useHarnesses(agent.companyId);
  const patch = usePatchAgent(agent.companyId, agent.id);

  const kind = agent.harness?.kind ?? null;
  const matrix = capabilities.data?.harnesses.find((harness) => harness.kind === kind) ?? null;
  // No matrix row (no harness chosen yet, or a kind the server does not report) hides nothing: the refusal that
  // matters is the server's, and a filter built on an answer we do not have would hide places that do work.
  const usable = (environment: Environment) => matrix === null || matrix.drivers[environment.driver] === "supported";

  // A disabled environment is not offered for the same reason an unsupported one is not: it cannot take work.
  const all = environments.data ?? [];
  const active = all.filter((environment) => environment.status === "active");
  const offered = active.filter(usable);
  const chosen = agent.environmentId ? (all.find((environment) => environment.id === agent.environmentId) ?? null) : null;
  // Where it already runs stays on the list even when it would not be offered now — an environment somebody has
  // since disabled is a fact about this agent, not an offer, and a control that reads blank hides it.
  const options = chosen && !offered.some((environment) => environment.id === chosen.id) ? [chosen, ...offered] : offered;
  const inherited = inheritedEnvironment(all, matrix);
  const inheritedLabel = inherited
    ? t(inherited.isDefault ? "companyDefault" : "harnessDefault", { name: inherited.name })
    : t("companyDefaultUnknown");
  const running = chosen ?? inherited;
  const harnessLabel = harnesses.data?.items.find((harness) => harness.kind === kind)?.label ?? null;
  // The places that can fail to answer. `local` is the machine the server runs on, so there is nothing to report.
  const remote = running && running.driver !== "local" ? running : null;

  return (
    <Card>
      <CardHeader className="p-[21px] pb-0">
        <CardTitle className="text-[16px] leading-[22px]">
          <h2>{t("heading")}</h2>
        </CardTitle>
        <CardDescription className="text-[13px] leading-[19px]">{t("subtitle")}</CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3 p-[21px] pt-4">
        <Select
          value={agent.environmentId ?? COMPANY_DEFAULT}
          disabled={agent.status === "retired" || environments.isPending || patch.isPending}
          onValueChange={(next) => patch.mutate({ environmentId: next === COMPANY_DEFAULT ? null : next }, { onSuccess: () => toast.success(t("saved")) })}
        >
          <SelectTrigger aria-label={t("heading")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={COMPANY_DEFAULT}>{inheritedLabel}</SelectItem>
            {options.map((environment) => (
              <SelectItem key={environment.id} value={environment.id}>
                {environment.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* True today, no blame in it, and deleted in P4b when the agent-runtime images make it false. */}
        {offered.length < active.length && harnessLabel ? <p className="text-[13px] leading-[19px] text-muted-foreground">{t("localOnly", { harness: harnessLabel })}</p> : null}

        {remote ? (
          <span className="flex min-w-0 flex-wrap items-center gap-2 text-[12px] leading-[17px] text-muted-foreground">
            {remote.lastProbe ? (
              <>
                <Badge variant={remote.lastProbe.ok ? "success" : "destructive"}>{te(remote.lastProbe.ok ? "probe.answered" : "probe.didNotAnswer")}</Badge>
                <span>{te("probe.at", { when: formatDateTime(remote.lastProbe.at) })}</span>
              </>
            ) : (
              <Badge variant="neutral">{te("probe.never")}</Badge>
            )}
          </span>
        ) : null}
      </CardContent>
    </Card>
  );
}
