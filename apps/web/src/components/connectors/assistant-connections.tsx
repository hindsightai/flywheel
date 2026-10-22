"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Badge, Button, Card, CardContent } from "@hindsight-os/ui";
import { usePublicMcpGrants, usePublicMcpSubscriptions, useRevokePublicMcpGrant, useStopPublicMcpSubscription } from "@/lib/api/public-mcp";

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "—");

/**
 * The other direction: assistants people have pointed at this company. Each is a person's own consent, so the
 * card says who, through what, with which sentences they agreed to — and the operator can end it. Under it,
 * what each is subscribed to, and why a subscription stopped if it did.
 */
export function AssistantConnections({ companyId }: { companyId: string }) {
  const t = useTranslations("connectors.assistants");
  const grants = usePublicMcpGrants(companyId);
  const subscriptions = usePublicMcpSubscriptions(companyId);
  const revoke = useRevokePublicMcpGrant(companyId);
  const stop = useStopPublicMcpSubscription(companyId);
  const live = (grants.data?.items ?? []).filter((grant) => !grant.revokedAt);
  if (!grants.data || live.length === 0) return null;
  return (
    <Card data-testid="assistant-connections">
      <CardContent className="flex flex-col gap-3 p-4">
        <div>
          <h2 className="text-sm font-semibold">{t("title")}</h2>
          <p className="text-[12px] text-muted-foreground">{t("subtitle")}</p>
        </div>
        <ul className="flex flex-col gap-3">
          {live.map((grant) => {
            const subs = (subscriptions.data?.items ?? []).filter((s) => s.grantId === grant.id);
            return (
              <li key={grant.id} className="flex flex-col gap-1 rounded-[10px] border border-border/60 p-3" data-testid={`grant-${grant.id}`}>
                <div className="flex flex-wrap items-center gap-2 text-[13px]">
                  <span className="font-medium">{grant.clientName}</span>
                  <span className="text-muted-foreground">{t("asUser", { name: grant.userName })}</span>
                  <span className="text-muted-foreground">{t("lastUsed", { when: when(grant.lastUsedAt) })}</span>
                  <div className="flex-1" />
                  <Button variant="outline" size="sm" disabled={revoke.isPending} onClick={() => revoke.mutate(grant.id, { onSuccess: () => toast.success(t("revoked", { name: grant.clientName })) })}>
                    {t("revoke")}
                  </Button>
                </div>
                <ul className="flex flex-wrap gap-1">
                  {grant.consentShown.map((sentence) => (
                    <li key={sentence}>
                      <Badge variant="outline">{sentence}</Badge>
                    </li>
                  ))}
                </ul>
                {subs.length > 0 ? (
                  <ul className="mt-1 flex flex-col gap-1 text-[12px]" data-testid="subscriptions">
                    {subs.map((sub) => (
                      <li key={sub.id} className="flex flex-wrap items-center gap-2">
                        <span>{sub.taskId ? t("taskSubscription", { origin: sub.urlOrigin }) : t("companySubscription", { origin: sub.urlOrigin })}</span>
                        <span className="text-muted-foreground">{t("delivered", { count: sub.delivered })}</span>
                        {sub.stoppedAt ? <Badge variant="destructive">{t("stopped", { reason: sub.stopReason ?? "" })}</Badge> : <Badge variant="outline">{t("until", { when: when(sub.expiresAt) })}</Badge>}
                        {!sub.stoppedAt ? (
                          <Button variant="ghost" size="sm" disabled={stop.isPending} onClick={() => stop.mutate(sub.id)}>
                            {t("stop")}
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
