"use client";

import { useState } from "react";
import { Gavel } from "lucide-react";
import { useTranslations } from "next-intl";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@hindsight-os/ui";
import { useApprovals, type ApprovalStatusFilter } from "@/lib/api/approvals";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { ApprovalCard } from "@/components/approvals/approval-card";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";

/** Spec §8 /approvals: everything the operator has been asked to decide, one card each, oldest first. `embedded`: as the inbox's tab, without its own frame. */
export function ApprovalsPage({ embedded = false }: { embedded?: boolean | undefined }) {
  const company = useCompany();
  const t = useTranslations("approvals");
  const [status, setStatus] = useState<ApprovalStatusFilter>("pending");
  const approvals = useApprovals(company.id, status);

  const Frame = embedded ? EmbeddedFrame : PageContainer;
  return (
    <Frame>
      {embedded ? null : <PageHeader title={t("title")} />}
      <Tabs value={status} onValueChange={(next) => setStatus(next === "all" ? "all" : "pending")}>
        <TabsList>
          <TabsTrigger value="pending">{t("tabPending")}</TabsTrigger>
          <TabsTrigger value="all">{t("tabAll")}</TabsTrigger>
        </TabsList>
        <TabsContent value={status} className="flex flex-col gap-3">
          {approvals.isPending ? (
            <TableSkeleton rows={2} />
          ) : approvals.error ? (
            <ErrorState error={approvals.error} onRetry={() => void approvals.refetch()} />
          ) : approvals.data.length === 0 ? (
            <EmptyState icon={Gavel} title={t("empty")} description={t("emptyHint")} />
          ) : (
            approvals.data.map((approval) => <ApprovalCard key={approval.id} approval={approval} companyId={company.id} slug={company.slug} />)
          )}
        </TabsContent>
      </Tabs>
    </Frame>
  );
}

function EmbeddedFrame({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-6">{children}</div>;
}
