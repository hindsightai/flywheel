"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@hindsight-os/ui";
import { useSecretVersions } from "@/lib/api/secrets-vault";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { formatDateTime } from "@/lib/format";

const TONE = { current: "success", superseded: "neutral", revoked: "destructive" } as const;

/**
 * A version is a number, a state and eight hex characters. The fingerprint is `sha256(value)` truncated: enough
 * to tell two versions apart, useless for recovering either. There is no row here that can carry a value.
 */
export function SecretVersions({ companyId, secretKey }: { companyId: string; secretKey: string }) {
  const t = useTranslations("secrets");
  const versions = useSecretVersions(companyId, secretKey, true);

  if (versions.isPending) return <TableSkeleton rows={2} />;
  if (versions.error) return <ErrorState error={versions.error} onRetry={() => void versions.refetch()} />;

  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("versions.heading")}</h3>
      {versions.data.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("versions.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {versions.data.map((version) => (
            <li key={version.version} className="flex flex-wrap items-center gap-2 text-[13px]">
              <span className="text-foreground">{t("version", { n: version.version })}</span>
              <Badge variant={TONE[version.status]}>{t(`status.${version.status}`)}</Badge>
              <span title={t("fingerprint")} className="font-mono text-[12px] text-muted-foreground">{version.fingerprint}</span>
              <span className="text-[12px] text-muted-foreground">{formatDateTime(version.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
