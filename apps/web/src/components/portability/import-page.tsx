"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { BundleSchema, CompanyBundle, type ImportPlan, type ImportPreview, type ImportRequest, type ImportResult } from "@hindsightai/shared";
import { Badge, Button, Card, CardContent, Input, Textarea } from "@hindsightai/ui";
import { Link } from "@/i18n/navigation";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { useApplyImport, useImportJobs, usePreviewImport } from "@/lib/api/portability";

type Target = "existing_company" | "new_company";
type Strategy = "rename" | "skip";

/**
 * Import: paste or pick the file, see the plan, then do it.
 *
 * The preview is not optional. The apply button only appears after a preview of the same request, so the
 * collisions and the warnings have been on screen before anything is written.
 */
export function ImportPage() {
  const company = useCompany();
  const t = useTranslations("portability.import");
  const jobs = useImportJobs(company.id);
  const preview = usePreviewImport(company.id);
  const apply = useApplyImport(company.id);
  const [text, setText] = useState("");
  const [target, setTarget] = useState<Target>("existing_company");
  const [newSlug, setNewSlug] = useState("");
  const [strategy, setStrategy] = useState<Strategy>("rename");
  const [pause, setPause] = useState(true);
  const [previewed, setPreviewed] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);

  const request = (): ImportRequest | null => {
    try {
      const data = JSON.parse(text);
      if (!BundleSchema.safeParse(data?.schema).success) {
        setParseError(t("notBundle"));
        return null;
      }
      const parsed = CompanyBundle.safeParse(data);
      if (!parsed.success) {
        const issue = parsed.error.issues[0]!;
        setParseError(t("invalidField", { path: issue.path.join("."), reason: issue.message }));
        return null;
      }
      const bundle = parsed.data;
      setParseError(null);
      return { source: { type: "inline", bundle }, include: {}, target: target === "new_company" ? { mode: "new_company", ...(newSlug ? { slug: newSlug } : {}) } : { mode: "existing_company" }, agents: "all", collisionStrategy: strategy, nameOverrides: {}, pauseAutomations: pause };
    } catch (err) {
      setParseError(err instanceof SyntaxError ? t("notJson") : t("notBundle"));
      return null;
    }
  };
  const readFile = async (file: File | undefined) => {
    if (!file) return;
    setText(await file.text());
    setParseError(null);
    setPreviewed(null);
    setResult(null);
  };

  return (
    <PageContainer className="max-w-[880px] xl:max-w-[880px] 2xl:max-w-[880px]">
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href={`/c/${company.slug}/settings/export`}>{t("toExport")}</Link>
          </Button>
        }
      />
      <Card>
        <CardContent className="flex flex-col gap-3 p-4">
          <label className="flex flex-col gap-1 text-[13px]">
            <span className="text-muted-foreground">{t("file")}</span>
            <input type="file" accept="application/json,.json" aria-label={t("file")} onChange={(event) => void readFile(event.target.files?.[0])} />
          </label>
          <label className="flex flex-col gap-1 text-[13px]">
            <span className="text-muted-foreground">{t("paste")}</span>
            <Textarea
              value={text}
              rows={6}
              aria-label={t("paste")}
              className="font-mono text-[12px]"
              onChange={(event) => {
                setText(event.target.value);
                setParseError(null);
                setPreviewed(null);
                setResult(null);
              }}
            />
          </label>
          {parseError ? <p role="alert" className="text-[13px] text-destructive">{parseError}</p> : null}
          <div className="flex flex-wrap items-end gap-3 text-[13px]">
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground">{t("target")}</span>
              <select value={target} aria-label={t("target")} className="rounded-md border border-border bg-background px-2 py-1" onChange={(event) => setTarget(event.target.value as Target)}>
                <option value="existing_company">{t("intoThis", { name: company.name })}</option>
                <option value="new_company">{t("intoNew")}</option>
              </select>
            </label>
            {target === "new_company" ? (
              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">{t("newSlug")}</span>
                <Input value={newSlug} onChange={(event) => setNewSlug(event.target.value)} placeholder="acme-two" aria-label={t("newSlug")} />
              </label>
            ) : null}
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground">{t("collisions")}</span>
              <select value={strategy} aria-label={t("collisions")} className="rounded-md border border-border bg-background px-2 py-1" onChange={(event) => setStrategy(event.target.value as Strategy)}>
                <option value="rename">{t("rename")}</option>
                <option value="skip">{t("skip")}</option>
              </select>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={pause} onChange={(event) => setPause(event.target.checked)} />
              {t("pause")}
            </label>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={preview.isPending || !text.trim()}
              onClick={() => {
                const input = request();
                if (input) preview.mutate(input, { onSuccess: setPreviewed });
              }}
            >
              {t("preview")}
            </Button>
            {previewed ? (
              <Button
                size="sm"
                disabled={apply.isPending}
                onClick={() => {
                  const input = request();
                  if (input)
                    apply.mutate(input, {
                      onSuccess: (made) => {
                        setResult(made);
                        toast.success(t("applied", { name: made.company.name }));
                      },
                    });
                }}
              >
                {t("apply")}
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>
      {previewed && !result ? <PreviewCard preview={previewed} /> : null}
      {result ? <ResultCard result={result} /> : null}
      {jobs.data && jobs.data.items.length > 0 ? (
        <Card>
          <CardContent className="flex flex-col gap-2 p-4">
            <h2 className="text-sm font-semibold">{t("jobs")}</h2>
            <ul className="flex flex-col gap-1 text-[13px]" data-testid="import-jobs">
              {jobs.data.items.map((job) => (
                <li key={job.id} className="flex flex-wrap items-center gap-2">
                  <span className="text-muted-foreground">{new Date(job.createdAt).toLocaleString()}</span>
                  <Badge variant={job.status === "failed" ? "destructive" : job.status === "applied" ? "default" : "outline"}>{t(`status.${job.status}`)}</Badge>
                  <span>{job.source}</span>
                  {job.error ? <span className="text-destructive">{job.error}</span> : null}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </PageContainer>
  );
}

function PlanList({ label, plans }: { label: string; plans: ImportPlan[] }) {
  if (plans.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-[13px] font-semibold">{label}</h3>
      <ul className="flex flex-col gap-0.5 text-[13px]">
        {plans.map((plan) => (
          <li key={plan.ref} className="flex flex-wrap items-center gap-2">
            <span>{plan.ref}</span>
            <Badge variant={plan.action === "create" ? "outline" : "destructive"}>{plan.action === "create" ? (plan.plannedRef !== plan.ref ? `→ ${plan.plannedRef}` : "create") : "skip"}</Badge>
            {plan.reason ? <span className="text-muted-foreground">{plan.reason}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function PreviewCard({ preview }: { preview: ImportPreview }) {
  const t = useTranslations("portability.import");
  return (
    <Card data-testid="import-preview">
      <CardContent className="flex flex-col gap-3 p-4">
        <h2 className="text-sm font-semibold">{preview.company.action === "create" ? t("willCreate", { name: preview.company.name, slug: preview.company.slug }) : t("willReuse", { name: preview.company.name })}</h2>
        <PlanList label={t("entity.agents")} plans={preview.agents} />
        <PlanList label={t("entity.skills")} plans={preview.skills} />
        <PlanList label={t("entity.projects")} plans={preview.projects} />
        <PlanList label={t("entity.routines")} plans={preview.routines} />
        <PlanList label={t("entity.pipelines")} plans={preview.pipelines} />
        <PlanList label={t("entity.labels")} plans={preview.labels} />
        <p className="text-[13px]">{t("tasksPlan", { create: preview.tasks.create, documents: preview.documents.create })}</p>
        {preview.envInputs.length > 0 ? (
          <div className="flex flex-col gap-1" data-testid="env-inputs">
            <h3 className="text-[13px] font-semibold">{t("needs")}</h3>
            <ul className="flex flex-col gap-0.5 text-[13px]">
              {preview.envInputs.map((input) => (
                <li key={input.key} className="flex flex-wrap items-center gap-2">
                  <code>{input.key}</code>
                  <Badge variant={input.status === "present" ? "outline" : "destructive"}>{t(`env.${input.status}`)}</Badge>
                  <span className="text-muted-foreground">{input.usedBy.join(", ")}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {preview.warnings.map((warning) => (
          <p key={warning} className="text-[13px] text-warning-text">
            {warning}
          </p>
        ))}
      </CardContent>
    </Card>
  );
}

function ResultCard({ result }: { result: ImportResult }) {
  const t = useTranslations("portability.import");
  const company = useCompany();
  const counts = { agents: result.agents, skills: result.skills, projects: result.projects, tasks: result.tasks, routines: result.routines, pipelines: result.pipelines, labels: result.labels };
  return (
    <Card data-testid="import-result">
      <CardContent className="flex flex-col gap-2 p-4">
        <h2 className="text-sm font-semibold">{t("done", { name: result.company.name })}</h2>
        <div className="flex flex-wrap gap-2">
          {Object.entries(counts).map(([key, outcomes]) => (
            <Badge key={key} variant="outline">
              {outcomes.filter((o) => o.action === "created").length} {t(`entity.${key}`)}
            </Badge>
          ))}
          <Badge variant="outline">
            {result.documents.created} {t("entity.documents")}
          </Badge>
        </div>
        {result.warnings.map((warning) => (
          <p key={warning} className="text-[13px] text-warning-text">
            {warning}
          </p>
        ))}
        {result.company.action === "created" ? (
          <Button size="sm" asChild className="w-fit">
            <Link href={`/c/${result.company.slug}`}>{t("open", { name: result.company.name })}</Link>
          </Button>
        ) : (
          <Button size="sm" variant="outline" asChild className="w-fit">
            <Link href={`/c/${company.slug}/agents`}>{t("seeAgents")}</Link>
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
