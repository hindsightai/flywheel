"use client";

import { UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Badge, Button, Card, CardContent } from "@hindsight-os/ui";
import { useDecideJoinRequest, useJoinRequests } from "@/lib/api/auth";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";

/** People asking to be let in. Two buttons, because there are two answers. */
export function JoinRequestsPanel({ companyId }: { companyId: string }) {
  const t = useTranslations("access.joinRequests");
  const requests = useJoinRequests(companyId);
  const decide = useDecideJoinRequest(companyId);

  if (requests.isPending) return <TableSkeleton rows={2} />;
  if (requests.error) return <ErrorState error={requests.error} onRetry={() => void requests.refetch()} />;
  const pending = requests.data.items.filter((request) => request.status === "pending");
  if (pending.length === 0) return <EmptyState icon={UserPlus} title={t("empty")} description={t("emptyHint")} />;

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("heading")}</h2>
      </div>
      <Card>
        <CardContent className="flex flex-col divide-y divide-border/40 p-0">
          {pending.map((request) => (
            <div key={request.id} className="flex items-center gap-3 px-[21px] py-3">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13px] font-medium text-foreground">{request.requestedBy.displayName}</span>
                {request.note ? <span className="truncate text-[12px] text-muted-foreground">{request.note}</span> : null}
              </span>
              <Badge variant="neutral">{t(`kind.${request.kind}`)}</Badge>
              <Button
                variant="outline"
                size="sm"
                disabled={decide.isPending}
                onClick={() => decide.mutate({ requestId: request.id, decision: "reject" }, { onSuccess: () => toast.success(t("rejected")) })}
              >
                {t("reject")}
              </Button>
              <Button
                variant="gradient"
                size="sm"
                disabled={decide.isPending}
                onClick={() => decide.mutate({ requestId: request.id, decision: "approve", role: "member" }, { onSuccess: () => toast.success(t("approved")) })}
              >
                {t("approve")}
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>
    </section>
  );
}
