"use client";

import { useState } from "react";
import { Bot, UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { AgentsTable } from "@/components/agents/agents-table";
import { HireAgentDialog } from "@/components/agents/hire-agent-dialog";

export function AgentsPage() {
  const company = useCompany();
  const t = useTranslations("agents");
  const agents = useAgents(company.id);
  const [hireOpen, setHireOpen] = useState(false);

  const hireButton = (
    <Button variant="gradient" onClick={() => setHireOpen(true)}>
      <UserPlus />
      {t("hire")}
    </Button>
  );

  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} actions={hireButton} />
      {agents.isPending ? (
        <TableSkeleton rows={3} />
      ) : agents.error ? (
        <ErrorState error={agents.error} onRetry={() => void agents.refetch()} />
      ) : agents.data.length === 0 ? (
        <EmptyState icon={Bot} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <AgentsTable agents={agents.data} slug={company.slug} />
      )}
      <HireAgentDialog open={hireOpen} onOpenChange={setHireOpen} companyId={company.id} candidates={agents.data ?? []} />
    </PageContainer>
  );
}
