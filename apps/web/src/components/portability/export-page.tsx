"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { BundleInclude, ExportPreview, FidelityReport } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Checkbox } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { apiOrigin } from "@/lib/api/client";
import { useCreateExport, useExports, useFidelity, usePreviewExport } from "@/lib/api/portability";

const INCLUDE_KEYS: (keyof BundleInclude)[] = ["company", "labels", "agents", "skills", "goals", "projects", "tasks", "routines", "pipelines", "documents"];
const when = (iso: string) => new Date(iso).toLocaleString();
const kb = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1_048_576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`);

/**
 * Export: what goes, what stays, and the file.
 *
 * The fidelity report is on the page before the button, not after: what the bundle cannot carry is the
 * thing somebody exporting a company most needs to know, and the honest place for it is beside the choice.
 */
export function ExportPage() {
  const company = useCompany();
  const t = useTranslations("portability.export");
  const fidelity = useFidelity(company.id);
  const exports = useExports(company.id);
  const preview = usePreviewExport(company.id);
  const create = useCreateExport(company.id);
  const [include, setInclude] = useState<Partial<BundleInclude>>({});
  const [previewed, setPreviewed] = useState<ExportPreview | null>(null);
  const request = { include, agents: "all" as const };
  return (
    <PageContainer className="max-w-[880px] xl:max-w-[880px] 2xl:max-w-[880px]">
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href={`/c/${company.slug}/settings/import`}>{t("toImport")}</Link>
          </Button>
        }
      />
      <Card>
        <CardContent className="flex flex-col gap-3 p-4">
          <h2 className="text-sm font-semibold">{t("include")}</h2>
          <div className="flex flex-wrap gap-3">
            {INCLUDE_KEYS.map((key) => (
              <label key={key} className="flex items-center gap-2 text-[13px]">
                <Checkbox checked={include[key] ?? true} aria-label={t(`entity.${key}`)} onCheckedChange={(checked) => setInclude({ ...include, [key]: checked === true })} />
                {t(`entity.${key}`)}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" disabled={preview.isPending} onClick={() => preview.mutate(request, { onSuccess: setPreviewed })}>
              {t("preview")}
            </Button>
            <Button size="sm" disabled={create.isPending} onClick={() => create.mutate(request, { onSuccess: (made) => toast.success(t("created", { size: kb(made.bundleBytes) })) })}>
              {t("export")}
            </Button>
          </div>
          {previewed ? (
            <div className="flex flex-col gap-1 text-[13px]" data-testid="export-preview">
              <div className="flex flex-wrap gap-2">
                {Object.entries(previewed.counts).map(([key, value]) => (
                  <Badge key={key} variant="outline">
                    {value} {key}
                  </Badge>
                ))}
                <Badge variant="outline">{kb(previewed.bundleBytes)}</Badge>
              </div>
              {previewed.warnings.map((warning) => (
                <p key={warning} className="text-warning">
                  {warning}
                </p>
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>
      <Fidelity report={fidelity.data} error={fidelity.error} retry={() => void fidelity.refetch()} />
      <Card>
        <CardContent className="flex flex-col gap-2 p-4">
          <h2 className="text-sm font-semibold">{t("past")}</h2>
          {exports.isPending ? (
            <CardSkeleton />
          ) : exports.error ? (
            <ErrorState error={exports.error} onRetry={() => void exports.refetch()} />
          ) : exports.data.items.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">{t("none")}</p>
          ) : (
            <ul className="flex flex-col gap-2" data-testid="exports">
              {exports.data.items.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center gap-2 text-[13px]">
                  <span className="text-muted-foreground">{when(item.createdAt)}</span>
                  <span>{t("summary", { agents: item.counts.agents, tasks: item.counts.tasks, size: kb(item.bundleBytes) })}</span>
                  <div className="flex-1" />
                  <Button variant="outline" size="sm" asChild>
                    <a href={`${apiOrigin()}${item.contentUrl}`} download>
                      <Download className="mr-1 size-4" />
                      {t("download")}
                    </a>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </PageContainer>
  );
}

function Fidelity({ report, error, retry }: { report: FidelityReport | undefined; error: unknown; retry: () => void }) {
  const t = useTranslations("portability.export");
  if (error) return <ErrorState error={error} onRetry={retry} />;
  if (!report) return <CardSkeleton />;
  return (
    <Card data-testid="fidelity">
      <CardContent className="flex flex-col gap-2 p-4">
        <h2 className="text-sm font-semibold">{t("staysBehind")}</h2>
        {report.warnings.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">{t("nothingStays")}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-[13px]">
            {report.warnings.map((warning) => (
              <li key={warning.code} className={warning.severity === "warning" ? "" : "text-muted-foreground"}>
                {warning.message}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
