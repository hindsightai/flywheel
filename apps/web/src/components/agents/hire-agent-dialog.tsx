"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { harnessesForAssignment, AGENT_ROLE_NAMES, pickDefaultManager, type Agent, type AgentHireInput, type AgentRole, type Team } from "@hindsightai/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label } from "@hindsightai/ui";
import { useHarnesses } from "@/lib/api/harnesses";
import { HarnessForm, type HarnessConfig } from "@/components/agents/harness-form";
import { ModelSource, RefreshHarness } from "@/components/harness/discovery";
import { useHireAgent } from "@/lib/api/agents";
import { usePatchTeam } from "@/lib/api/teams";
import { fieldErrors } from "@/lib/api/client";
import { Disclosure } from "@/components/disclosure";
import { Field, fieldControlProps } from "@/components/field";
import { ManagerSelect } from "@/components/manager-select";
import { RolePicker } from "@/components/agents/role-picker";

function HireHarness({ companyId, kind, config, onKind, onConfig }: { companyId: string; kind: string; config: HarnessConfig; onKind: (kind: string) => void; onConfig: (config: HarnessConfig) => void }) {
  const t = useTranslations("agents.harness");
  const harnesses = useHarnesses(companyId);
  const runnable = harnessesForAssignment(harnesses.data?.items ?? []).filter(h => h.adapter);
  const selected = runnable.find(h => h.kind === kind);
  return <>
    <label className="flex flex-col gap-1 text-sm">{t("kind")}
      <select value={kind} onChange={event => onKind(event.target.value)} className="rounded-md border border-border bg-background p-2">
        <option value="">{t("recommended")}</option>
        {runnable.map(h => <option key={h.kind} value={h.kind}>{h.label}</option>)}
      </select>
    </label>
    {selected && <>
      <ModelSource harness={selected} multipleWorkers={(harnesses.data?.items.filter(item => item.kind === kind && item.status !== "missing").length ?? 0) > 1} />
      {selected.modelCheck?.error && <RefreshHarness harness={selected} companyId={companyId} retry />}
      <HarnessForm key={selected.kind} fields={selected.fields} modelHarness={selected} value={config} onChange={onConfig} disabled={false} />
    </>}
  </>;
}

const hasCeo = (agents: Agent[]) => agents.some((agent) => agent.role === "ceo" && agent.status !== "retired");

/**
 * Hire agent (roadmap P0): a role and an optional name. The server fills the title, charter, and manager from the
 * role; the dialog shows the manager it will get behind "More" and sends only what the operator changed, so a plain
 * hire is `{ role }`. The first hire defaults to CEO; once the company has one, to Generalist.
 */
export function HireAgentDialog({ open, onOpenChange, companyId, candidates, team }: { open: boolean; onOpenChange: (open: boolean) => void; companyId: string; candidates: Agent[]; team?: Team | undefined }) {
  const t = useTranslations("agents.hireDialog");
  const hire = useHireAgent(companyId);
  // Hired from a team's page, the agent joins that team. The hire itself names no team, so the team is changed next.
  const join = usePatchTeam(companyId);
  const [chosenRole, setChosenRole] = useState<AgentRole | null>(null);
  const [kind, setKind] = useState("");
  const [config, setConfig] = useState<HarnessConfig>({});
  const [name, setName] = useState("");
  // undefined: untouched, the server picks the CEO; null or an id: the operator's choice.
  const [managerId, setManagerId] = useState<string | null | undefined>(undefined);
  const errors = fieldErrors(hire.error);
  const role = chosenRole ?? (hasCeo(candidates) ? "general" : "ceo");
  const effectiveManager = managerId === undefined ? pickDefaultManager(role, candidates) : managerId;
  const nameHint = t("nameHint", { label: AGENT_ROLE_NAMES[role] });

  const close = (next: boolean) => {
    if (!next) {
      setChosenRole(null);
      setKind("");
      setConfig({});
      setName("");
      setManagerId(undefined);
      hire.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (hire.isPending) return;
    const body: AgentHireInput = { role };
    if (kind) body.harness = { kind, config };
    if (name.trim()) body.name = name.trim();
    if (managerId !== undefined) body.reportsToAgentId = managerId;
    hire.mutate(body, {
      onSuccess: (hired) => {
        if (team) join.mutate({ teamId: team.id, patch: { agentIds: [...team.agentIds, hired.id] } }, { onSuccess: () => toast.success(t("hiredInto", { name: hired.name, team: team.name })) });
        else toast.success(t("hired", { name: hired.name }));
        close(false);
      },
    });
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("heading")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <div className="flex flex-col gap-1.5">
            <Label className="text-[13px]">{t("role")}</Label>
            <RolePicker value={role} onChange={setChosenRole} label={t("role")} />
            {errors.role ? (
              <p role="alert" className="text-[12px] leading-[17px] text-danger-text">
                {errors.role}
              </p>
            ) : null}
          </div>
          <Field id="hire-name" label={t("name")} hint={nameHint} error={errors.name}>
            <Input id="hire-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={AGENT_ROLE_NAMES[role]} maxLength={120} {...fieldControlProps("hire-name", { error: errors.name, hint: nameHint })} />
          </Field>
          <Disclosure label={t("more")} forceOpen={errors.reportsToAgentId !== undefined}>
            <Field id="hire-manager" label={t("manager")} error={errors.reportsToAgentId}>
              <ManagerSelect id="hire-manager" value={effectiveManager} onChange={setManagerId} candidates={candidates} {...fieldControlProps("hire-manager", { error: errors.reportsToAgentId })} />
            </Field>
            <HireHarness companyId={companyId} kind={kind} config={config} onKind={next => { setKind(next); setConfig({}); }} onConfig={setConfig} />
          </Disclosure>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="gradient" disabled={hire.isPending}>
              {hire.isPending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
