"use client";

import { companyReturnPath } from "@/lib/company-return-path";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Link } from "@/i18n/navigation";
import { useToolPermissions } from "@/lib/api/tool-permissions";
import { ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { ToolPolicy } from "@hindsight-os/shared";
import { Button, Table, TableBody, TableHead, TableHeader, TableRow } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { useErrorToast } from "@/lib/api/errors";
import { useDeleteToolPolicy, useReorderToolPolicies, useToolConnections, useToolPolicies, useToolProfiles } from "@/lib/api/tool-access";
import { isLimit, type PolicyNames } from "@/lib/tool-policies";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { AuditTable } from "@/components/tools/audit-table";
import { OlderRulesSection } from "@/components/tools/older-rules-section";
import { PermissionTable } from "@/components/tools/permission-table";
import { PolicyDialog } from "@/components/tools/policy-dialog";
import { PolicyRow } from "@/components/tools/policy-row";
import { PolicyTestPanel } from "@/components/tools/policy-test-panel";
import { ProfilesSection } from "@/components/tools/profiles-section";

/**
 * Task C3: the organization's Tools page. First the permission of each tool for every team, in the same table that
 * each team's page shows. Then the limits: rate limits, blocks, and policies that name an agent or an effect. Then
 * the profiles and the audit.
 *
 * The limits show in the order that the server applies them. A policy of one tool or one connection and a trust rule
 * are permissions now. They stay in the database, because they give reach. They are not limits, so a section under
 * the limits lists them apart. A move sends the whole order back. Those policies keep their places in it.
 */
export function PoliciesPage() {
  const company = useCompany();
  const t = useTranslations("tools");
  const params = useSearchParams();
  const connection = params?.get("connection");
  const action = params?.get("action");
  const returnTo = companyReturnPath(params?.get("returnTo") ?? null, company.slug);
  const permissions = useToolPermissions(company.id, null);
  useEffect(() => {
    if (!permissions.isSuccess) return;
    const id = connection && action ? `permission-${connection}-${encodeURIComponent(action)}` : window.location.hash.slice(1);
    if (!id.startsWith("permission-")) return;
    const row = document.getElementById(id);
    if (row) {
      row.tabIndex = -1;
      row.focus({ preventScroll: true });
      row.scrollIntoView?.({ block: "center" });
    }
  }, [connection, action, permissions.isSuccess]);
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

  const all = policies.data ?? [];
  const limits = all.filter(isLimit);

  const move = (from: number, to: number) => {
    if (to < 0 || to >= limits.length) return;
    const next = [...limits];
    const [moved] = next.splice(from, 1);
    if (!moved) return;
    next.splice(to, 0, moved);
    // The whole list goes back, and it names each policy once. Each limit takes the next place that a limit had.
    // Each other policy keeps its place.
    let index = 0;
    const order = all.map((policy) => (isLimit(policy) ? next[index++]! : policy));
    reorder.mutate(
      order.map((policy) => policy.id),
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

      {returnTo && <Link href={returnTo} className="w-fit text-sm text-primary hover:underline">{t("backToTools")}</Link>}

      {testing ? <PolicyTestPanel companyId={company.id} agents={agents.data ?? []} policies={all} profiles={profiles.data ?? []} onClose={() => setTesting(false)} /> : null}

      <section className="flex flex-col gap-3" aria-labelledby="every-team-heading" data-testid="every-team-permissions">
        <h2 id="every-team-heading" className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
          {t("everyTeam.heading")}
        </h2>
        <p className="max-w-[72ch] text-[12px] leading-[17px] text-muted-foreground">{t("everyTeam.hint")}</p>
        <PermissionTable businessFunctionId={null} />
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="limits-heading" data-testid="limits">
        <h2 id="limits-heading" className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
          {t("rules.heading")}
        </h2>
        <p className="max-w-[72ch] text-[12px] leading-[17px] text-muted-foreground">{t("rules.hint")}</p>
        {policies.isPending ? (
          <TableSkeleton rows={3} />
        ) : policies.error ? (
          <ErrorState error={policies.error} onRetry={() => void policies.refetch()} />
        ) : limits.length === 0 ? (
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
                {limits.map((policy, index) => (
                  <PolicyRow key={policy.id} policy={policy} names={names} index={index} total={limits.length} onMove={move} onRemove={drop} busy={busy} />
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <OlderRulesSection policies={all} names={names} busy={busy} onRemove={drop} />

      <ProfilesSection companyId={company.id} />

      <section className="flex flex-col gap-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("audit.heading")}</h2>
        <p className="text-[12px] leading-[17px] text-muted-foreground">{t("audit.hint")}</p>
        <AuditTable />
      </section>

      {/* Mounted only while open: the form reads the connection list, and a closed dialog should ask nothing. */}
      {dialogOpen ? <PolicyDialog companyId={company.id} connections={connections.data ?? []} agents={agents.data ?? []} open onOpenChange={setDialogOpen} /> : null}
    </PageContainer>
  );
}
