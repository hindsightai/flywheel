"use client";

import { useState } from "react";
import { FolderKanban, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { useGoals } from "@/lib/api/goals";
import { useProjects } from "@/lib/api/projects";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { NewProjectDialog } from "@/components/projects/new-project-dialog";
import { ProjectsTable } from "@/components/projects/projects-table";

export function ProjectsPage() {
  const company = useCompany();
  const t = useTranslations("projects");
  const projects = useProjects(company.id);
  const goals = useGoals(company.id);
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Button variant="gradient" onClick={() => setCreateOpen(true)}>
            <Plus />
            {t("create")}
          </Button>
        }
      />
      {projects.isPending ? (
        <TableSkeleton rows={3} />
      ) : projects.error ? (
        <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
      ) : projects.data.length === 0 ? (
        <EmptyState icon={FolderKanban} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <ProjectsTable projects={projects.data} goals={goals.data ?? []} goalsPending={goals.isPending} slug={company.slug} companyId={company.id} />
      )}
      <NewProjectDialog open={createOpen} onOpenChange={setCreateOpen} company={company} />
    </PageContainer>
  );
}
