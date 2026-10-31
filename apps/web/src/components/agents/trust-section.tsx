"use client";

import { useId, useState } from "react";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { LOW_TRUST_TOOL_CLASSES, type AgentTrust, type AgentTrustPatch, type Claim, type LowTrustBoundary, type ToolClassName, type TrustPreset } from "@hindsight-os/shared";
import { Badge, Button, IconButton, Label, RadioGroup, RadioGroupItem, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from "@hindsight-os/ui";
import { useProjects } from "@/lib/api/projects";
import { useSecrets } from "@/lib/api/secrets-vault";
import { useAgentTrust, usePatchAgentTrust } from "@/lib/api/trust";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { TaskPicker } from "@/components/tasks/task-picker";

/**
 * `en.json` cannot key these by their own name: next-intl reads a dot as a namespace separator, so a key of
 * "git.read" would be looked up as classes › git › read and come back as the key itself.
 */
const CLASS_MESSAGE: Record<ToolClassName, string> = { "git.read": "gitRead", "github.pr.read": "githubPrRead", "tests.local": "testsLocal" };

const EMPTY_BOUNDARY: LowTrustBoundary = { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] };

/**
 * The agent page's Trust tab: how far the agent is trusted, where a reviewed one may work, what that leaves it
 * allowed to do, and whether anyone but its manager may hand it work.
 *
 * The claims are shown and never edited: they follow from the preset, and a checklist of twenty-four of them would be
 * twenty-four decisions the operator has no way to make well. The boundary is the one thing a reviewed agent needs,
 * so Save waits for it rather than letting the server answer 400 with a sentence about a boundary.
 */
export function TrustSection({ companyId, agentId }: { companyId: string; agentId: string }) {
  const trust = useAgentTrust(companyId, agentId);
  if (trust.isPending) return <CardSkeleton />;
  if (trust.error) return <ErrorState error={trust.error} onRetry={() => void trust.refetch()} />;
  // Keyed on the stored state so a change made elsewhere reloads the form; a refetch after this form's own save does not.
  return <TrustForm key={`${trust.data.preset}-${trust.data.assignment.blockAssignment}`} companyId={companyId} agentId={agentId} trust={trust.data} />;
}

function TrustForm({ companyId, agentId, trust }: { companyId: string; agentId: string; trust: AgentTrust }) {
  const t = useTranslations("trust");
  // The two P5a controls name tools and credentials, and their copy lives with the rest of the tool vocabulary.
  const tt = useTranslations("tools");
  const base = useId();
  const patch = usePatchAgentTrust(companyId, agentId);
  const [preset, setPreset] = useState<TrustPreset>(trust.preset);
  const [boundary, setBoundary] = useState<LowTrustBoundary>(trust.boundary ?? EMPTY_BOUNDARY);
  const [blockAssignment, setBlockAssignment] = useState(trust.assignment.blockAssignment);
  const [canAssign, setCanAssign] = useState(trust.canAssignTasks);
  const [taskLabels, setTaskLabels] = useState<Record<string, string>>({});

  const reviewed = preset === "low_trust_review";
  const projects = useProjects(companyId, { enabled: reviewed });
  const chosenProjects = (projects.data ?? []).filter((project) => boundary.projectIds.includes(project.id));
  const unchosenProjects = (projects.data ?? []).filter((project) => !boundary.projectIds.includes(project.id));
  // The vault's key list, which returns keys and never values. Asked for only under review, because the two
  // controls below are the only readers and a standard agent shows neither.
  const secrets = useSecrets(companyId, { enabled: reviewed });
  const unchosenClasses = LOW_TRUST_TOOL_CLASSES.filter((cls) => !boundary.allowedToolClasses.includes(cls));
  const unchosenKeys = (secrets.data ?? []).map((secret) => secret.key).filter((key) => !boundary.allowedSecretBindings.includes(key));
  // A reviewed agent needs *some* fence named, and any of the four counts as one: where it may work, which
  // tools it may use, or which credentials it may resolve. The rule is "say something", not "say projects".
  const hasBoundary = boundary.projectIds.length > 0 || boundary.taskIds.length > 0 || boundary.allowedToolClasses.length > 0 || boundary.allowedSecretBindings.length > 0;

  const save = () => {
    const next: AgentTrustPatch = { preset, boundary: reviewed ? boundary : null, assignment: { mode: trust.assignment.mode, blockAssignment } };
    patch.mutate(next, { onSuccess: () => toast.success(t("saved")) });
  };

  // Saved at once, on its own: the switch is the whole decision, and the next run reads it.
  const turnAssign = (on: boolean) => {
    setCanAssign(on);
    patch.mutate({ canAssignTasks: on }, { onSuccess: () => toast.success(on ? t("canAssignOn") : t("canAssignOff")), onError: () => setCanAssign(!on) });
  };

  return (
    <section className="flex flex-col gap-6 rounded-lg border border-border bg-card p-[21px]">
      <div className="flex flex-col gap-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("permissions")}</h2>
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <Label htmlFor={`${base}-can-assign`} className="text-[13px]">
              {t("canAssign")}
            </Label>
            <p className="text-[12px] leading-[17px] text-muted-foreground">{t("canAssignHint")}</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[12px] text-muted-foreground">{canAssign ? t("on") : t("off")}</span>
            <Switch id={`${base}-can-assign`} aria-label={t("canAssign")} checked={canAssign} onCheckedChange={turnAssign} disabled={patch.isPending} />
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("legend")}</h2>
        <RadioGroup value={preset} onValueChange={(value) => setPreset(value === "low_trust_review" ? "low_trust_review" : "standard")} aria-label={t("legend")}>
          {(["standard", "low_trust_review"] as const).map((option) => (
            <div key={option} className="flex items-start gap-3">
              <RadioGroupItem id={`${base}-${option}`} value={option} className="mt-0.5" />
              <div className="flex flex-col gap-0.5">
                <Label htmlFor={`${base}-${option}`} className="text-[13px]">
                  {option === "standard" ? t("standard") : t("lowTrust")}
                </Label>
                <p className="text-[12px] leading-[17px] text-muted-foreground">{option === "standard" ? t("standardHint") : t("lowTrustHint")}</p>
              </div>
            </div>
          ))}
        </RadioGroup>
      </div>

      {reviewed ? (
        <div className="flex flex-col gap-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("boundary")}</h3>
          <p className="text-[12px] leading-[17px] text-muted-foreground">{t("boundaryHint")}</p>
          {/* Keyed on what has been chosen so the trigger falls back to its placeholder after each pick: the control adds, it does not hold a selection. */}
          <Select key={boundary.projectIds.length} onValueChange={(projectId) => setBoundary({ ...boundary, projectIds: [...boundary.projectIds, projectId] })} disabled={unchosenProjects.length === 0}>
            <SelectTrigger aria-label={t("project")}>
              <SelectValue placeholder={t("projectPlaceholder")} />
            </SelectTrigger>
            <SelectContent>
              {unchosenProjects.map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  {project.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <TaskPicker
            companyId={companyId}
            inputLabel={t("task")}
            actionLabel={t("addTask")}
            onPick={(task) => {
              setTaskLabels((labels) => ({ ...labels, [task.id]: task.identifier }));
              setBoundary((current) => (current.taskIds.includes(task.id) ? current : { ...current, taskIds: [...current.taskIds, task.id] }));
            }}
          />
          {hasBoundary ? (
            <ul className="flex flex-wrap items-center gap-2">
              {chosenProjects.map((project) => (
                <Chip key={project.id} label={project.name} onRemove={() => setBoundary({ ...boundary, projectIds: boundary.projectIds.filter((id) => id !== project.id) })} />
              ))}
              {boundary.taskIds.map((taskId) => (
                <Chip key={taskId} label={taskLabels[taskId] ?? taskId} onRemove={() => setBoundary({ ...boundary, taskIds: boundary.taskIds.filter((id) => id !== taskId) })} />
              ))}
            </ul>
          ) : (
            <p className="text-[12px] leading-[17px] text-muted-foreground">{t("nothingChosen")}</p>
          )}

          {/*
            P5a: the two fences that existed in the data and nowhere in the interface. `allowedToolClasses` was
            stored, read by nothing and editable nowhere; `allowedSecretBindings` is new. Both are add-only
            pickers keyed on what has been chosen, exactly like the project control above.
          */}
          <h3 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{tt("allowedClasses")}</h3>
          <p className="text-[12px] leading-[17px] text-muted-foreground">{tt("allowedClassesHint")}</p>
          <Select
            key={`classes-${boundary.allowedToolClasses.length}`}
            onValueChange={(value) => setBoundary((current) => ({ ...current, allowedToolClasses: [...current.allowedToolClasses, value as ToolClassName] }))}
            disabled={unchosenClasses.length === 0}
          >
            <SelectTrigger aria-label={tt("allowedClasses")}>
              <SelectValue placeholder={tt("allowedClassesPlaceholder")} />
            </SelectTrigger>
            <SelectContent>
              {unchosenClasses.map((cls) => (
                <SelectItem key={cls} value={cls}>
                  {tt(`classes.${CLASS_MESSAGE[cls]}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {boundary.allowedToolClasses.length > 0 ? (
            <ul className="flex flex-wrap items-center gap-2">
              {boundary.allowedToolClasses.map((cls) => (
                <Chip key={cls} label={tt(`classes.${CLASS_MESSAGE[cls]}`)} onRemove={() => setBoundary({ ...boundary, allowedToolClasses: boundary.allowedToolClasses.filter((name) => name !== cls) })} />
              ))}
            </ul>
          ) : null}

          <h3 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{tt("allowedSecrets")}</h3>
          <p className="text-[12px] leading-[17px] text-muted-foreground">{tt("allowedSecretsHint")}</p>
          <Select
            key={`secrets-${boundary.allowedSecretBindings.length}`}
            onValueChange={(value) => setBoundary((current) => ({ ...current, allowedSecretBindings: [...current.allowedSecretBindings, value] }))}
            disabled={unchosenKeys.length === 0}
          >
            <SelectTrigger aria-label={tt("allowedSecrets")}>
              <SelectValue placeholder={tt("allowedSecretsPlaceholder")} />
            </SelectTrigger>
            <SelectContent>
              {unchosenKeys.map((key) => (
                <SelectItem key={key} value={key}>
                  {key}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {boundary.allowedSecretBindings.length > 0 ? (
            <ul className="flex flex-wrap items-center gap-2">
              {boundary.allowedSecretBindings.map((key) => (
                <Chip key={key} label={key} onRemove={() => setBoundary({ ...boundary, allowedSecretBindings: boundary.allowedSecretBindings.filter((name) => name !== key) })} />
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-3">
        <h3 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("claims")}</h3>
        <p className="text-[12px] leading-[17px] text-muted-foreground">{t("claimsHint")}</p>
        {trust.effectiveClaims.length === 0 ? (
          <p className="text-[13px] leading-[19px] text-muted-foreground">{t("noClaims")}</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {trust.effectiveClaims.map((claim: Claim) => (
              <li key={claim}>
                <Badge variant="neutral">{t(`claimLabel.${claim}`)}</Badge>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={`${base}-assignment`} className="text-[13px]">
          {t("assignment")}
        </Label>
        <Switch id={`${base}-assignment`} aria-label={t("assignment")} checked={blockAssignment} onCheckedChange={setBlockAssignment} />
      </div>

      <div className="flex justify-end">
        <Button variant="gradient" size="sm" onClick={save} disabled={patch.isPending || (reviewed && !hasBoundary)}>
          {patch.isPending ? t("saving") : t("save")}
        </Button>
      </div>
    </section>
  );
}

function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  const t = useTranslations("trust");
  return (
    <li className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 py-0.5 pl-2.5 pr-1 text-[12px] text-foreground">
      {label}
      <IconButton aria-label={t("remove", { name: label })} variant="ghost" onClick={onRemove}>
        <X />
      </IconButton>
    </li>
  );
}
