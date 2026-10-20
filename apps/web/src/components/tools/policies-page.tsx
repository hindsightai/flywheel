"use client";

import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { ToolPolicy } from "@hindsight-os/shared";
import { Button, Table, TableBody, TableHead, TableHeader, TableRow } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { useErrorToast } from "@/lib/api/errors";
import { useDeleteToolPolicy, useReorderToolPolicies, useToolConnections, useToolPolicies, useToolProfiles } from "@/lib/api/tool-access";
import type { PolicyNames } from "@/lib/tool-policies";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { AuditTable } from "@/components/tools/audit-table";
import { PolicyDialog } from "@/components/tools/policy-dialog";
import { PolicyRow } from "@/components/tools/policy-row";
import { PolicyTestPanel } from "@/components/tools/policy-test-panel";
import { ProfilesSection } from "@/components/tools/profiles-section";
import { TrustRulesSection } from "@/components/tools/trust-rules-section";

/**
 * Everything the operator reads and changes about what agents may do, on one page and in the order enforcement
 * reads it: the rulebook top to bottom, who gets what, the permissions already remembered, and what happened.
 *
 * The order shown is the order applied. That is the whole reason the table is a table and the position is a
 * number the row carries: a list sorted by anything else would be a lie about how a call is decided.
 */
export function PoliciesPage() {
  const company = useCompany();
  const t = useTranslations("tools");
  const toastError = useErrorToast();
  const policies = useToolPolicies(company.id);
  const connections = useToolConnections(company.id);
  const profiles = useToolProfiles(company.id);
  const agents = useAgents(company.id);
  const reorder = useReorderToolPolicies(company.id);
  const remove = useDeleteToolPolicy(company.id);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [testing, setTesting] = useState(false);

  const names: PolicyNames = {
    connections: Object.fromEntries((connections.data ?? []).map((connection) => [connection.id, connection.name])),
    agents: Object.fromEntries((agents.data ?? []).map((agent) => [agent.id, agent.name])),
  };

  const move = (from: number, to: number) => {
    const current = policies.data ?? [];
    if (to < 0 || to >= current.length) return;
    const next = [...current];
    const [moved] = next.splice(from, 1);
    if (!moved) return;
    next.splice(to, 0, moved);
    // The whole list goes back, every rule named once: a reorder that posted one rule's new rank would leave the
    // others to be inferred, and two operators reordering at once would interleave into an order neither chose.
    reorder.mutate(
      next.map((policy) => policy.id),
      { onSuccess: () => toast.success(t("rules.reordered")), onError: (err) => toastError(err) },
    );
  };

  const drop = (policy: ToolPolicy) => remove.mutate(policy.id, { onSuccess: () => toast.success(t("rules.removed", { name: policy.name })), onError: (err) => toastError(err) });

  const busy = reorder.isPending || remove.isPending;

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <span className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setTesting((open) => !open)}>
              {t("tryIt")}
            </Button>
            <Button variant="gradient" size="sm" onClick={() => setDialogOpen(true)}>
              {t("rules.add")}
            </Button>
          </span>
        }
      />

      {testing ? <PolicyTestPanel companyId={company.id} agents={agents.data ?? []} policies={policies.data ?? []} profiles={profiles.data ?? []} onClose={() => setTesting(false)} /> : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("rules.heading")}</h2>
        <p className="text-[12px] leading-[17px] text-muted-foreground">{t("rules.hint")}</p>
        {policies.isPending ? (
          <TableSkeleton rows={3} />
        ) : policies.error ? (
          <ErrorState error={policies.error} onRetry={() => void policies.refetch()} />
        ) : policies.data.length === 0 ? (
          <EmptyState icon={ShieldCheck} title={t("rules.empty")} description={t("rules.emptyHint")} />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("rules.columns.order")}</TableHead>
                  <TableHead>{t("rules.columns.name")}</TableHead>
                  <TableHead>{t("rules.columns.does")}</TableHead>
                  <TableHead>
                    <span className="sr-only">{t("rules.columns.state")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {policies.data.map((policy, index) => (
                  <PolicyRow key={policy.id} policy={policy} names={names} index={index} total={policies.data.length} onMove={move} onRemove={drop} busy={busy} />
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <ProfilesSection companyId={company.id} />
      <TrustRulesSection companyId={company.id} />

      <section className="flex flex-col gap-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("audit.heading")}</h2>
        <p className="text-[12px] leading-[17px] text-muted-foreground">{t("audit.hint")}</p>
        <AuditTable />
      </section>

      {/* Mounted only while open: the form reads the connection list, and a closed dialog should ask nothing. */}
      {dialogOpen ? <PolicyDialog companyId={company.id} connections={connections.data ?? []} open onOpenChange={setDialogOpen} /> : null}
    </PageContainer>
  );
}
