"use client";

import { useTranslations } from "next-intl";
import { useSecretBindings } from "@/lib/api/secrets-vault";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";

/**
 * What this key reaches. A binding resolves in the server at the moment of a tool call and has nowhere else to
 * go, so this list is the whole answer to "who could use this credential?" — and it is names, never values.
 */
export function SecretBindings({ companyId, secretKey }: { companyId: string; secretKey: string }) {
  const t = useTranslations("secrets");
  const bindings = useSecretBindings(companyId, secretKey, true);

  if (bindings.isPending) return <TableSkeleton rows={1} />;
  if (bindings.error) return <ErrorState error={bindings.error} onRetry={() => void bindings.refetch()} />;

  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("bindings.heading")}</h3>
      {bindings.data.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("bindings.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {bindings.data.map((binding) => (
            <li key={binding.id} className="text-[13px] text-foreground">
              {t("usedBy", { name: binding.label ?? binding.configPath })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
