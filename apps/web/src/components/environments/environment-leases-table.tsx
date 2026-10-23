"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { EnvironmentLease, EnvironmentLeaseStatus } from "@hindsight-os/shared";
import { Badge, Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useEnvironmentLeases, useReleaseEnvironmentLease } from "@/lib/api/environments";
import { useErrorToast } from "@/lib/api/errors";
import { useTask } from "@/lib/api/tasks";
import { formatDateTime } from "@/lib/format";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";

const TONE: Record<EnvironmentLeaseStatus, "info" | "success" | "neutral" | "destructive" | "warning"> = {
  pending: "info",
  active: "success",
  released: "neutral",
  failed: "destructive",
  pending_cleanup: "warning",
};

/**
 * The task a lease was taken on, as a link. The lease carries the task's id and a link needs its identifier,
 * so the task is read on demand — one small query per row that has one, and nothing for the rows that do not.
 */
function LeaseTaskLink({ companyId, taskId }: { companyId: string; taskId: string }) {
  const company = useCompany();
  const task = useTask(companyId, taskId);
  if (!task.data) return null;
  return (
    <Link href={`/c/${company.slug}/tasks/${task.data.identifier}`} className="font-mono text-foreground hover:underline">
      {task.data.identifier}
    </Link>
  );
}

/**
 * What the lease was taken for. A browser's lease (P4b D3) says "Browser" where a run's says "Run", because the
 * operator reading a `failed` row wants to know whether the thing still out there is a sandbox a run left or a
 * browser pod a session left — the fix is on a different page for each. A throwaway probe's lease names neither.
 */
function LeasePurpose({ companyId, lease }: { companyId: string; lease: EnvironmentLease }) {
  const t = useTranslations("environments.leases");
  const word = lease.browserSessionId !== null ? t("browser") : lease.runId !== null ? t("run") : null;
  return (
    <span className="flex flex-col gap-0.5">
      {word ? <span>{word}</span> : null}
      {lease.taskId ? <LeaseTaskLink companyId={companyId} taskId={lease.taskId} /> : null}
    </span>
  );
}

/**
 * What this environment is holding, and what it failed to let go of.
 *
 * The second half is why the table is on the page at all. A lease the reaper could not tear down ends `failed`
 * carrying the provider's last words and the provider's own id for the thing it made — a Modal sandbox id, a
 * Kubernetes Job name — and that row is a bill nobody else can see. So the id and the message are **on the row**,
 * not behind a disclosure, and the row offers the one action that helps: ask the provider again, by hand.
 */
export function EnvironmentLeasesTable({ companyId, environmentId }: { companyId: string; environmentId: string }) {
  const t = useTranslations("environments.leases");
  const toastError = useErrorToast();
  const leases = useEnvironmentLeases(companyId, environmentId);
  const release = useReleaseEnvironmentLease(companyId);

  if (leases.isPending) return <TableSkeleton rows={2} />;
  if (leases.error) return <ErrorState error={leases.error} onRetry={() => void leases.refetch()} />;
  if (leases.data.length === 0) return <p className="text-[13px] leading-[19px] text-muted-foreground">{t("empty")}</p>;

  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("columns.status")}</TableHead>
            <TableHead>{t("columns.for")}</TableHead>
            <TableHead>{t("columns.providerId")}</TableHead>
            <TableHead>{t("columns.taken")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("columns.action")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {leases.data.map((lease) => (
            <TableRow key={lease.id}>
              <TableCell>
                <span className="flex flex-col gap-1">
                  <Badge variant={TONE[lease.status]}>{t(`status.${lease.status}`)}</Badge>
                  {/* Verbatim, on the row: the operator is reading this to find out what is still out there. */}
                  {lease.failureReason ? <span className="font-mono text-[12px] leading-[17px] text-muted-foreground">{lease.failureReason}</span> : null}
                </span>
              </TableCell>
              <TableCell className="text-[12px]">
                <LeasePurpose companyId={companyId} lease={lease} />
              </TableCell>
              <TableCell className="font-mono text-[12px]">{lease.providerLeaseId ?? t("none")}</TableCell>
              <TableCell className="text-[12px] text-muted-foreground">{formatDateTime(lease.acquiredAt)}</TableCell>
              <TableCell>
                {lease.status === "released" ? null : (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={release.isPending}
                    onClick={() => release.mutate(lease.id, { onSuccess: () => toast.success(t("released")), onError: (err) => toastError(err) })}
                  >
                    {release.isPending ? t("releasing") : t("release")}
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
