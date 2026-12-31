"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { harnessesForAssignment, type Agent, type EnvironmentCheck } from "@hindsightai/shared";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, cn } from "@hindsightai/ui";
import { useClearAgentError, usePatchAgent, useTestAgentEnvironment } from "@/lib/api/agents";
import { useHarnesses } from "@/lib/api/harnesses";
import { HarnessForm, type HarnessConfig } from "@/components/agents/harness-form";
import { ErrorState } from "@/components/error-state";
import { ModelSource, RefreshHarness, ReleaseStatus } from "@/components/harness/discovery";

const TONE: Record<EnvironmentCheck["level"], string> = { info: "text-muted-foreground", warn: "text-warning-text", error: "text-danger-text" };

/** "How this agent runs": pick a detected harness, fill its fields, test the setup. Nothing here mentions the runtime's internals. */
export function HarnessSection({ agent }: { agent: Agent }) {
  const t = useTranslations("agents.harness");
  const harnesses = useHarnesses(agent.companyId, { agentId: agent.id });
  // Only the ones an agent can be run on: the endpoint also reports coding agents detected on the machine that nothing
  // can run yet, and offering one of those would be a choice the user cannot act on.
  const runnable = (harnesses.data?.items ?? []).filter((h) => h.adapter);
  const patch = usePatchAgent(agent.companyId, agent.id);
  const clearError = useClearAgentError(agent.companyId, agent.id);
  const test = useTestAgentEnvironment(agent.companyId, agent.id);
  const [kind, setKind] = useState(agent.harness?.kind ?? "");
  const [config, setConfig] = useState<HarnessConfig>(agent.harness?.config ?? {});
  const [runtimeId, setRuntimeId] = useState("");
  const installations = runnable.filter(h => h.kind === kind);
  const [assignment] = harnessesForAssignment(installations);
  const selected = installations.find(h => h.runtimeId === runtimeId) ?? installations[0];
  const dirty = kind !== (agent.harness?.kind ?? "") || JSON.stringify(config) !== JSON.stringify(agent.harness?.config ?? {});
  return (
    <Card>
      <CardHeader className="p-[21px] pb-0">
        <CardTitle className="text-[16px] leading-[22px]">
          <h2>{t("heading")}</h2>
        </CardTitle>
        <CardDescription className="text-[13px] leading-[19px]">{t("subtitle")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 p-[21px] pt-4">
        {harnesses.data && runnable.length === 0 && <div className="flex items-center gap-2 text-sm" role="status">
          {t("noRuntimes")} <Button variant="outline" size="sm" onClick={() => void harnesses.refetch()}>{t("retry")}</Button>
        </div>}
        {harnesses.error && <ErrorState error={harnesses.error} onRetry={() => void harnesses.refetch()} />}
        <Select
          value={kind}
          onValueChange={(next) => {
            setKind(next);
            setConfig({});
          }}
          disabled={harnesses.isPending || patch.isPending}
        >
          <SelectTrigger aria-label={t("kind")}>
            <SelectValue placeholder={t("choose")} />
          </SelectTrigger>
          <SelectContent>
            {runnable.filter((item, i) => runnable.findIndex(h => h.kind === item.kind) === i).map((h) => (
              <SelectItem key={h.kind} value={h.kind} description={h.status === "ready" ? t("ready") : h.status === "needs_login" ? t("needsLogin") : t("missing")}>
                {h.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {/* What detection had to say about the chosen harness. Detection names no next step — it cannot know where its
            answer is read — so this card adds its own: the button below. */}
        {selected?.detail ? (
          <p className="text-[13px] leading-[19px] text-muted-foreground">
            {selected.detail}
            {selected.detailCode === "probe_timeout" ? <span> {t("probeTimeoutNext")}</span> : null}
          </p>
        ) : null}
        {installations.length > 1 && <label className="flex flex-col gap-1 text-sm">{t("runtime")}
          <select className="rounded-md border border-border bg-background p-2" value={selected?.runtimeId ?? ""} onChange={e => setRuntimeId(e.target.value)}>
            {installations.map(h => <option key={h.runtimeId ?? "local"} value={h.runtimeId ?? ""}>{h.runtimeLabel ?? h.runtimeId ?? h.label}</option>)}
          </select>
        </label>}
        {selected && (selected.releaseCheck || selected.modelCheck) && <>
          <ReleaseStatus harness={selected} />
          {(selected.releaseCheck?.error || selected.modelCheck?.error) && <RefreshHarness harness={selected} companyId={agent.companyId} agentId={agent.id} />}
          <ModelSource harness={selected} />
        </>}
        {installations.length > 1 && assignment?.modelCheck && <p className="text-sm text-muted-foreground">{t("sharedChoices")}</p>}
        {selected && assignment ? <HarnessForm modelHarness={assignment} savedModel={agent.harness?.kind === kind ? agent.harness.config.model : undefined} key={kind} fields={selected.fields} value={config} onChange={setConfig} disabled={patch.isPending} /> : null}
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" disabled={!agent.harness || test.isPending} onClick={() => test.mutate()}>
            {test.isPending ? t("testing") : t("test")}
          </Button>
          <Button variant="outline" disabled={!dirty || !kind || patch.isPending} onClick={() =>
              patch.mutate(
                { harness: { kind, config } },
                {
                  onSuccess: () => {
                    toast.success(t("saved"));
                    // The setup the run refused is the setup they just changed. Clearing the stop also wakes the agent
                    // for its open tasks, so nobody has to find the Wake button after a fix.
                    const code = agent.runtime.blockedReason?.code;
                    if (code === "setup_invalid" || code === "setup_invalid_default") clearError.mutate();
                  },
                },
              )
            }
          >
            {patch.isPending ? t("saving") : t("save")}
          </Button>
        </div>
        {test.data ? (
          <ul aria-label={t("checks")} className="flex flex-col gap-1 text-[13px] leading-[19px]">
            {test.data.checks.map((check) => (
              <li key={check.code} className={cn(TONE[check.level])}>
                {check.message}
                {check.hint ? <span className="text-muted-foreground"> {check.hint}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}
