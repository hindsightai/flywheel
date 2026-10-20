"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@hindsight-os/ui";
import { useErrorToast } from "@/lib/api/errors";
import { useRevokeTrustRule, useTrustRules } from "@/lib/api/tool-access";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";

/**
 * The yeses the operator has already given, listed apart from the rulebook because that is what they are: not
 * rules anyone wrote, but calls that were approved once with "don't ask me again" ticked. Taking one back is a
 * single button, and the next call of that shape asks again — which is also what happens on its own if the tool's
 * schema changes, because the rule records the version it was given for.
 */
export function TrustRulesSection({ companyId }: { companyId: string }) {
  const t = useTranslations("tools");
  const toastError = useErrorToast();
  const rules = useTrustRules(companyId);
  const revoke = useRevokeTrustRule(companyId);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("trustRules.heading")}</h2>
      <p className="text-[12px] leading-[17px] text-muted-foreground">{t("trustRules.hint")}</p>
      {rules.isPending ? (
        <TableSkeleton rows={2} />
      ) : rules.error ? (
        <ErrorState error={rules.error} onRetry={() => void rules.refetch()} />
      ) : rules.data.length === 0 ? (
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t("trustRules.empty")}</p>
      ) : (
        <ul className="flex flex-col overflow-hidden rounded-[16px] border border-border bg-card">
          {rules.data.map((rule) => (
            <li key={rule.id} className="flex flex-wrap items-center gap-3 border-b border-border/40 px-[21px] py-3 last:border-b-0">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[13px] text-foreground">{rule.name}</span>
                <span className="text-[12px] leading-[17px] text-muted-foreground">{t("rule.trust_rule")}</span>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate(rule.id, { onSuccess: () => toast.success(t("revoked", { name: rule.name })), onError: (err) => toastError(err) })}
              >
                {t("revoke")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
