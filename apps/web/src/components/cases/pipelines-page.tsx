"use client";

import { useState } from "react";
import { GitBranch } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Pipeline } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Input, Label, Switch, Textarea } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCreatePipeline, usePatchPipeline, usePipelines } from "@/lib/api/cases";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { Disclosure } from "@/components/disclosure";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";

/** A slug from a stage name, so nobody has to invent a key for every stage they type. */
const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

/** The pipelines, with their stages and how many cases are in each. */
export function PipelinesPage() {
  const company = useCompany();
  const t = useTranslations("pipelines");
  const pipelines = usePipelines(company.id);
  const create = useCreatePipeline(company.id);
  const patch = usePatchPipeline(company.id);

  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [stageNames, setStageNames] = useState("Triage\nWorking\nDone");
  const items = pipelines.data?.items ?? [];

  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} />

      <Card>
        <CardContent className="p-[21px]">
          <Disclosure label={t("create")}>
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!key.trim() || !name.trim() || create.isPending) return;
                const stages = stageNames
                  .split("\n")
                  .map((line) => line.trim())
                  .filter((line) => line.length > 0)
                  .map((stageName, index, all) => ({
                    key: slugOf(stageName),
                    name: stageName,
                    description: "",
                    position: index,
                    ownerAgentId: null,
                    automation: { kind: "none" as const },
                    // The last stage is where a case finishes, which is what makes the pipeline complete.
                    isTerminal: index === all.length - 1,
                    slaMinutes: null,
                  }));
                create.mutate(
                  { key: key.trim(), name: name.trim(), description: "", intakeForm: [], stages },
                  {
                    onSuccess: () => {
                      setKey("");
                      setName("");
                      toast.success(t("created"));
                    },
                  },
                );
              }}
            >
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex min-w-[160px] flex-col gap-1.5">
                  <Label htmlFor="pipeline-key">{t("key")}</Label>
                  <Input id="pipeline-key" value={key} onChange={(event) => setKey(event.target.value)} placeholder="support" maxLength={60} />
                </div>
                <div className="flex min-w-[200px] flex-1 flex-col gap-1.5">
                  <Label htmlFor="pipeline-name">{t("name")}</Label>
                  <Input id="pipeline-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} />
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="pipeline-stages">{t("stageNames")}</Label>
                <Textarea id="pipeline-stages" rows={4} value={stageNames} onChange={(event) => setStageNames(event.target.value)} />
                <p className="text-[12px] text-muted-foreground">{t("stageNamesHint")}</p>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex-1" />
                <Button type="submit" variant="default" disabled={!key.trim() || !name.trim() || create.isPending}>
                  {t("createSubmit")}
                </Button>
              </div>
            </form>
          </Disclosure>
        </CardContent>
      </Card>

      {pipelines.isError ? <ErrorState error={pipelines.error} onRetry={() => void pipelines.refetch()} /> : null}
      {pipelines.isPending ? <CardSkeleton /> : null}
      {pipelines.isSuccess && items.length === 0 ? <EmptyState icon={GitBranch} title={t("empty")} description={t("emptyHint")} /> : null}

      <ul className="flex flex-col gap-2">
        {items.map((entry) => (
          <PipelineRow key={entry.id} pipeline={entry} slug={company.slug} onToggle={(enabled) => patch.mutate({ pipelineId: entry.id, patch: { enabled } })} />
        ))}
      </ul>
    </PageContainer>
  );
}

function PipelineRow({ pipeline, slug, onToggle }: { pipeline: Pipeline; slug: string; onToggle: (enabled: boolean) => void }) {
  const t = useTranslations("pipelines");
  return (
    <li className="flex flex-col gap-2 rounded-[12px] border border-border bg-card px-[17px] py-3" data-testid={`pipeline-${pipeline.id}`}>
      <div className="flex flex-wrap items-center gap-3">
        <Switch checked={pipeline.enabled} aria-label={pipeline.enabled ? t("disabled") : t("enabled")} onCheckedChange={onToggle} />
        <Link href={`/c/${slug}/pipelines/${pipeline.id}/settings`} className="text-[13px] font-medium text-foreground hover:underline">
          {pipeline.name}
        </Link>
        <span className="font-mono text-[11px] text-muted-foreground">{pipeline.key}</span>
        <Badge variant="neutral">{t("open", { count: pipeline.openCaseCount })}</Badge>
        <div className="flex-1" />
        <Button variant="outline" size="sm" asChild>
          <Link href={`/c/${slug}/pipelines/${pipeline.id}/settings`}>{t("settings")}</Link>
        </Button>
      </div>
      {/* The stages in order, each with what is sitting in it: the shape of the pipeline at a glance. */}
      <ol className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
        {pipeline.stages.map((stage) => (
          <li key={stage.id} className="flex items-center gap-1.5">
            <span className="text-foreground">{stage.name}</span>
            <span>({stage.openCount})</span>
            {stage.isTerminal ? <span>·</span> : <span>→</span>}
          </li>
        ))}
      </ol>
    </li>
  );
}
