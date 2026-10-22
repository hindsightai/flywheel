"use client";

import { useState } from "react";
import { Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CASE_STATUSES, type Case } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCases, useFileCase, usePipelines } from "@/lib/api/cases";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { Disclosure } from "@/components/disclosure";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { formatDateTime } from "@/lib/format";

const ANY = "any";

/** The cases, filtered by pipeline, stage and status, with the form that files one. */
export function CasesPage() {
  const company = useCompany();
  const t = useTranslations("cases");
  const [status, setStatus] = useState<string>("open");
  const [pipelineId, setPipelineId] = useState<string>(ANY);
  const pipelines = usePipelines(company.id);
  const cases = useCases(company.id, { status, ...(pipelineId === ANY ? {} : { pipelineId }) });
  const file = useFileCase(company.id);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [filePipeline, setFilePipeline] = useState<string>(ANY);
  const items = cases.data?.items ?? [];

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href={`/c/${company.slug}/review-queue`}>{t("title")}</Link>
          </Button>
        }
      />

      <Card>
        <CardContent className="p-[21px]">
          <Disclosure label={t("file")}>
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!title.trim() || file.isPending) return;
                file.mutate(
                  { title: title.trim(), description: description.trim(), fields: {}, priority: 0, pipelineId: filePipeline === ANY ? null : filePipeline, parentCaseId: null, labelIds: [] },
                  {
                    onSuccess: () => {
                      setTitle("");
                      setDescription("");
                      toast.success(t("filed"));
                    },
                  },
                );
              }}
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="case-title">{t("caseTitle")}</Label>
                <Input id="case-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="case-description">{t("description")}</Label>
                <Textarea id="case-description" rows={3} value={description} onChange={(event) => setDescription(event.target.value)} />
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex min-w-[180px] flex-col gap-1.5">
                  <Label htmlFor="case-pipeline">{t("pipeline")}</Label>
                  <Select value={filePipeline} onValueChange={setFilePipeline}>
                    <SelectTrigger id="case-pipeline" aria-label={t("pipeline")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ANY}>{t("noPipeline")}</SelectItem>
                      {(pipelines.data?.items ?? []).map((entry) => (
                        <SelectItem key={entry.id} value={entry.id}>
                          {entry.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex-1" />
                <Button type="submit" variant="default" disabled={!title.trim() || file.isPending}>
                  {t("fileSubmit")}
                </Button>
              </div>
            </form>
          </Disclosure>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-[160px] flex-col gap-1.5">
          <Label htmlFor="case-filter-status">{t("status.all")}</Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger id="case-filter-status" aria-label={t("status.all")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("status.all")}</SelectItem>
              {CASE_STATUSES.map((value) => (
                <SelectItem key={value} value={value}>
                  {t(`status.${value}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex min-w-[180px] flex-col gap-1.5">
          <Label htmlFor="case-filter-pipeline">{t("pipeline")}</Label>
          <Select value={pipelineId} onValueChange={setPipelineId}>
            <SelectTrigger id="case-filter-pipeline" aria-label={t("pipeline")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>{t("status.all")}</SelectItem>
              {(pipelines.data?.items ?? []).map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>
                  {entry.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {cases.isError ? <ErrorState error={cases.error} onRetry={() => void cases.refetch()} /> : null}
      {cases.isPending ? <CardSkeleton /> : null}
      {cases.isSuccess && items.length === 0 ? <EmptyState icon={Workflow} title={t("empty")} description={t("emptyHint")} /> : null}

      <ul className="flex flex-col gap-2">
        {items.map((entry) => (
          <CaseRow key={entry.id} subject={entry} slug={company.slug} />
        ))}
      </ul>
    </PageContainer>
  );
}

function CaseRow({ subject, slug }: { subject: Case; slug: string }) {
  const t = useTranslations("cases");
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-[12px] border border-border bg-card px-[17px] py-3" data-testid={`case-${subject.id}`}>
      <Link href={`/c/${slug}/cases/${subject.id}`} className="font-mono text-[11px] text-muted-foreground hover:underline">
        {subject.identifier}
      </Link>
      <Link href={`/c/${slug}/cases/${subject.id}`} className="min-w-0 text-[13px] font-medium text-foreground hover:underline">
        {subject.title}
      </Link>
      {subject.stageName ? <Badge variant="neutral">{subject.stageName}</Badge> : null}
      {/* A blocked case says so in the list: it is the reason it is not moving. */}
      {subject.blockers.length > 0 ? <Badge variant="warning">{subject.blockers[0]?.cause}</Badge> : null}
      {subject.labels.map((label) => (
        <Badge key={label.id} variant="neutral">
          {label.name}
        </Badge>
      ))}
      <div className="flex-1" />
      <span className="text-[12px] text-muted-foreground">{subject.claimedByAgentName ? t("claimedBy", { name: subject.claimedByAgentName }) : t("unclaimed")}</span>
      <span className="text-[12px] text-muted-foreground">{formatDateTime(subject.createdAt)}</span>
    </li>
  );
}
